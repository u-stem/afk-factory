import type { CiExposureSource } from "@/server/application/ports/ci-exposure-source";
import type { Clock } from "@/server/application/ports/clock";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubReplies } from "@/server/application/ports/github-replies";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type {
  PostableEntry,
  PostableRequest,
  PostTarget,
  ReplyPostStore,
} from "@/server/application/ports/reply-post-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/receive-github-comments";
import { judgeCommentWorkflows } from "@/server/domain/ci-exposure";
import type { GithubCommentKind } from "@/server/domain/github-comment";
import {
  canRetryPost,
  composeReply,
  copiesText,
  FAILURE_NOTICE,
  type LocalNames,
  POST_WINDOW_MS,
  replyLink,
  type ReplyPost,
  type ReplyPostReason,
  revealsLocalName,
  STALE_POSTING_MS,
  trustedCommentUrl,
} from "@/server/domain/github-reply";
import { renderReplyBody } from "@/server/domain/reply-body";

export type PostGithubReplies = () => Promise<void>;

// 投稿する1件。答えを持つ中身への返信(`entry`)か、依頼ごとの知らせ(`notice`)。
type Reply = NonNullable<PostableEntry["reply"]>;
type EntryJob = {
  readonly target: PostTarget;
  readonly entry: PostableEntry;
  readonly reply: Reply;
};
type NoticeJob = { readonly target: PostTarget };
type Job = EntryJob | NoticeJob;
// 依頼ごとに、知らせ(失敗か中止の実行)か、中身ごとの返信(成功した実行)のどちらかだけが入る。
type Plan = {
  readonly notices: readonly NoticeJob[];
  readonly entries: readonly EntryJob[];
};

// 本文を載せてよいかの、ワークフローの関所の答え。`null` は、載せてよいこと。
type FrameOnly = "comment_workflow" | "workflow_unreadable" | null;

// 投稿するコメントの種別と、書く先。受け取り記録に書く種別は、書く先で決まる。
type Destination =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "conversation" };

// 結果の記録の対象にならなかったものを数える。
const NO_RESULT = undefined;

/**
 * ファクトリーの返信を、GitHub に投稿するユースケースを作る。
 *
 * 投稿するのは、GitHub のコメントから受け取った中身への返信と、失敗か中止で終わった依頼への、PR の1つの知らせだけである。
 * 画面と CLI で打った依頼と、その答えは、投稿しない。対象は保存先が決める(`ReplyPostStore.listPostable`)。
 * 投稿は、依頼の実行が終わった後に流す。実行の結果と作業項目の状態は、変えない。
 * 初めて流した時刻(`ReplyPostStore.enabledAt`)より前に終わった実行は、対象にしない。止まっていた間に終わった実行の返信を、後からまとめて投稿しないため。
 *
 * 1つの依頼は、次の順に進める。
 * 1. 結果が成功なら、答えを持つ中身ごとの返信を、失敗か中止なら、依頼ごとの知らせを、投稿の対象にする。記録が終わった(試し直せない)ものは除く
 * 2. 関所5: PR を GitHub から読む。PR が開いていて、先頭が、ファクトリーが最後に push したコミットのときだけ進む。違えば、何も投稿せず、`skipped` を書く
 * 3. 知らせは、決まった文(`FAILURE_NOTICE`)を PR の会話に投稿する。本文がないので、次の関所は掛けない
 * 4. 関所1: 既定のブランチのワークフローを読む。コメントで動くものがあるか、読めなければ、本文を外した枠だけを投稿する
 * 5. 中身ごとに、本文を決める。
 *    - 関所2: 本文を、ふつうの文にする(`renderReplyBody`)。外を指す URL があれば、止める(`held`)
 *    - 関所3: この Mac のパスや、画面で打った依頼の文との長い重なりがあれば、止める
 *    - 関所4: 秘密の値の走査にかける。見つかったか、走査できなければ、止める
 * 6. 投稿の権利を取る(`begin`)。GitHub を呼ぶ前に書くので、結果が分からない呼び出しは、試し直さない
 * 7. 投稿し、結果を記録する。確かに断られたら、数回まで間を空けて試し直す。結果が分からなければ、試し直さない
 *
 * 止めた返信は、自動では試し直さない。GitHub を読めなかったときは、何も記録せず、次の回に回す。
 * 回数の上限に当たったら、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。
 * ログには、固定の文と、ID と区分だけを書く。返信の本文と、見つかった値は書かない。
 *
 * @param deps 投稿の記録、PR を読む ports、投稿する ports、ワークフローを読む ports、秘密の値の走査、実行の記録、この Mac の名前、時刻と ID の ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分の投稿を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createPostGithubReplies(deps: {
  readonly store: ReplyPostStore;
  readonly comments: Pick<GithubComments, "readPullRequest">;
  readonly replies: GithubReplies;
  readonly ciExposure: Pick<CiExposureSource, "readWorkflows">;
  readonly leaks: Pick<LeakScanner, "scanText">;
  readonly runs: Pick<RunRepository, "lastPushedSha">;
  /** 本文に出してはいけない、この Mac のパスとユーザー名。 */
  readonly local: LocalNames;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly log: (message: string) => void;
}): PostGithubReplies {
  // 問い合わせの回数の上限に当たったときに、問い合わせを控える時刻(ミリ秒)。
  let backoffUntilMs = 0;

  function id(): string {
    return deps.idGenerator.generate();
  }

  // GitHub を呼ばずに決めた結果を、すべての対象に書く。
  function settleAll(
    jobs: readonly Job[],
    state: "held" | "skipped",
    reason: ReplyPostReason,
  ): void {
    for (const job of jobs) settle(job, state, reason);
  }

  function settle(
    job: Job,
    state: "held" | "skipped",
    reason: ReplyPostReason,
  ): void {
    if (
      deps.store.settle(job.target, { state, reason }, id(), deps.clock.now())
    ) {
      deps.log(
        `Did not post a reply of the change request ${job.target.requestId} to GitHub: ${state} (${reason})`,
      );
    }
  }

  // 権利を取り、投稿し、結果を書く。権利を取れなければ(記録がある)、何もしない。
  // GitHub を呼んだ後に、結果を書く前に止まると、記録は `posting` のまま残り、結果が分からないものになる。
  async function send(
    request: PostableRequest,
    job: Job,
    input: {
      readonly text: string;
      readonly destination: Destination;
      readonly pullRequestId: string;
      readonly state: "posted" | "posted_frame_only";
      readonly reason: ReplyPostReason | null;
    },
  ): Promise<void> {
    if (!deps.store.begin(job.target, id(), deps.clock.now())) return;
    const answer =
      input.destination.kind === "thread"
        ? await deps.replies.replyToThread({
            threadId: input.destination.threadId,
            body: input.text,
          })
        : await deps.replies.commentOnPullRequest({
            pullRequestId: input.pullRequestId,
            body: input.text,
          });
    const at = deps.clock.now();
    if (!answer.ok) {
      deps.store.fail(
        job.target,
        answer.outcome === "rejected" ? "rejected" : "unknown_outcome",
        at,
      );
      deps.log(
        `Could not post a reply of the change request ${request.requestId} to GitHub: ${answer.outcome}`,
      );
      return;
    }
    const kind: GithubCommentKind =
      input.destination.kind === "thread" ? "review_comment" : "issue_comment";
    deps.store.complete(
      job.target,
      {
        state: input.state,
        reason: input.reason,
        nodeId: answer.comment.nodeId,
        url: trustedCommentUrl(answer.comment.url, request.repository),
        kind,
        originRunId: request.originRunId,
      },
      at,
    );
    deps.log(
      `Posted a reply of the change request ${request.requestId} to ${request.repository}#${request.prNumber} (${input.state})`,
    );
  }

  // 秘密の値の走査。見つかったか、走査できなければ、止める理由を返す。
  async function scan(
    plain: string,
    text: string,
  ): Promise<"leak_found" | "leak_scan_failed" | undefined> {
    const result = await deps.leaks.scanText({
      title: plain,
      body: text,
      signal: new AbortController().signal,
    });
    if (result.kind === "found") return "leak_found";
    return result.kind === "failed" ? "leak_scan_failed" : NO_RESULT;
  }

  // 中身1件への返信を投稿する。関所2から4を通ったものだけを、本文つきで投稿する。
  async function postEntry(
    request: PostableRequest,
    job: EntryJob,
    context: {
      readonly pullRequestId: string;
      readonly frameOnly: FrameOnly;
      readonly screenBodies: readonly string[];
    },
  ): Promise<void> {
    const { entry, reply } = job;
    const destination: Destination | undefined =
      entry.kind === "review_comment"
        ? entry.threadNodeId === null
          ? undefined
          : { kind: "thread", threadId: entry.threadNodeId }
        : { kind: "conversation" };
    if (destination === undefined) {
      settle(job, "skipped", "no_thread");
      return;
    }
    const link = replyLink({
      repository: request.repository,
      prNumber: request.prNumber,
      kind: entry.kind,
      databaseId: entry.databaseId,
    });
    const base = {
      kind: reply.kind,
      commitSha: request.pushedSha,
      replyLink: link,
    };
    if (context.frameOnly !== null) {
      const frame = composeReply({ ...base, body: null });
      if (frame === undefined) {
        settle(job, "skipped", "no_pushed_commit");
        return;
      }
      await send(request, job, {
        text: frame,
        destination,
        pullRequestId: context.pullRequestId,
        state: "posted_frame_only",
        reason: context.frameOnly,
      });
      return;
    }
    const rendered = renderReplyBody(reply.body, request.repository);
    if (rendered.kind === "held") {
      settle(job, "held", rendered.reason);
      return;
    }
    const text = composeReply({ ...base, body: rendered.text });
    if (text === undefined) {
      settle(job, "skipped", "no_pushed_commit");
      return;
    }
    // 関所3。エスケープの前の文と、投稿する全文の両方を確かめる。
    const checked = [rendered.plain, text];
    if (checked.some((part) => revealsLocalName(part, deps.local))) {
      settle(job, "held", "local_path");
      return;
    }
    if (checked.some((part) => copiesText(part, context.screenBodies))) {
      settle(job, "held", "copied_text");
      return;
    }
    const leak = await scan(rendered.plain, text);
    if (leak !== undefined) {
      settle(job, "held", leak);
      return;
    }
    await send(request, job, {
      text,
      destination,
      pullRequestId: context.pullRequestId,
      state: "posted",
      reason: null,
    });
  }

  // 投稿する対象を決める。成功した実行は、答えを持つ中身ごとに。失敗か中止の実行は、依頼ごとの知らせ。
  // 記録が終わっていて、試し直せないものは、対象にしない。
  function planOf(request: PostableRequest, now: Date): Plan {
    const open = (post: ReplyPost | null): boolean =>
      post === null || canRetryPost(post, now);
    if (request.result !== "succeeded") {
      return {
        notices: open(request.notice)
          ? [{ target: { requestId: request.requestId, entryId: null } }]
          : [],
        entries: [],
      };
    }
    return {
      notices: [],
      entries: request.entries.flatMap((entry): EntryJob[] =>
        entry.reply !== null && open(entry.post)
          ? [
              {
                target: { requestId: request.requestId, entryId: entry.id },
                entry,
                reply: entry.reply,
              },
            ]
          : [],
      ),
    };
  }

  async function postFor(
    request: PostableRequest,
  ): Promise<"done" | "backoff"> {
    const plan = planOf(request, deps.clock.now());
    const jobs: readonly Job[] = [...plan.notices, ...plan.entries];
    if (jobs.length === 0) return "done";
    const where = `${request.repository}#${request.prNumber}`;
    // 関所5。
    const snapshot = await deps.comments.readPullRequest(
      request.repository,
      request.prNumber,
    );
    if (!snapshot.ok) {
      deps.log(
        `Skipped the replies of ${where} for now: could not read the pull request (${snapshot.failure})`,
      );
      return snapshot.failure === "gh_rate_limited" ? "backoff" : "done";
    }
    if (snapshot.value === null) {
      settleAll(jobs, "skipped", "pull_request_unreadable");
      return "done";
    }
    const { pullRequest } = snapshot.value;
    if (pullRequest.state !== "OPEN") {
      settleAll(jobs, "skipped", "pull_request_closed");
      return "done";
    }
    const pushed = deps.runs.lastPushedSha(request.originRunId);
    if (pushed === null || pullRequest.headSha !== pushed) {
      settleAll(jobs, "skipped", "head_changed");
      return "done";
    }
    // 知らせには本文がないので、関所1から4は要らない。
    if (plan.notices.length > 0) {
      for (const notice of plan.notices) {
        await send(request, notice, {
          text: FAILURE_NOTICE,
          destination: { kind: "conversation" },
          pullRequestId: pullRequest.id,
          state: "posted",
          reason: null,
        });
      }
      return "done";
    }
    // 関所1。
    const workflows = await deps.ciExposure.readWorkflows(request.repository);
    if (!workflows.ok) {
      deps.log(
        `Skipped the replies of ${where} for now: could not read the workflows (${workflows.failure})`,
      );
      return workflows.failure === "gh_rate_limited" ? "backoff" : "done";
    }
    const verdict = judgeCommentWorkflows(workflows.value);
    const frameOnly: FrameOnly =
      verdict === "clear"
        ? null
        : verdict === "comment_workflow"
          ? "comment_workflow"
          : "workflow_unreadable";
    const screenBodies = deps.store.screenBodies(request.originRunId);
    for (const job of plan.entries) {
      await postEntry(request, job, {
        pullRequestId: pullRequest.id,
        frameOnly,
        screenBodies,
      });
    }
    return "done";
  }

  return async () => {
    const now = deps.clock.now();
    if (now.getTime() < backoffUntilMs) return;
    const abandoned = deps.store.abandonStale(
      now.getTime() - STALE_POSTING_MS,
      now,
    );
    if (abandoned > 0) {
      deps.log(
        `Marked ${abandoned} post(s) to GitHub as unknown: the server stopped before it wrote the result`,
      );
    }
    // 初めて動かす前に終わった実行の返信は、さかのぼって投稿しない。
    const enabledAt = deps.store.enabledAt(now);
    const requests = deps.store.listPostable(
      Math.max(enabledAt.getTime(), now.getTime() - POST_WINDOW_MS),
    );
    for (const request of requests) {
      if ((await postFor(request)) === "backoff") {
        backoffUntilMs = deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS;
        return;
      }
    }
  };
}
