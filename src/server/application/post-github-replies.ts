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
import {
  judgeCommentWorkflows,
  strictestCommentVerdict,
} from "@/server/domain/ci-exposure";
import type { GithubCommentKind } from "@/server/domain/github-comment";
import {
  canRetryPost,
  composeReply,
  copiesText,
  copyFragments,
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

/** 1回の回で GitHub に書く数の上限。残りは、次の回に回す。GitHub の、書き込みの続けて出す数の決まりに、近づけないため。 */
export const MAX_WRITES_PER_ROUND = 10;

/** 1回の回の中で、続けて書く2つの間に置く長さ(ミリ秒)。GitHub は、書き込みを1秒以上空けるよう求めている。 */
export const WRITE_PAUSE_MS = 1000;

/** 回数の上限以外の理由で、GitHub を読めなかった依頼を、最初に試し直すまでの長さ(ミリ秒)。続けて読めなければ、倍にする。 */
export const READ_RETRY_BASE_MS = 2 * 60 * 1000;

/** 読めなかった依頼を、試し直すまでの長さの上限(ミリ秒)。3日の間に、1分ごとに読み続けないため。 */
export const READ_RETRY_MAX_MS = 60 * 60 * 1000;

// 1つの対象を進めた後の、続け方。
// - `go`: 次に進む
// - `later`: 回数の上限以外の理由で、読めなかったか、例外が出た。この依頼は、間を空けて試し直し、ほかの依頼に進む
// - `backoff`: 回数の上限に当たったので、回を終える
// - `full`: 書く数の上限に達したので、回を終える
type Next = "go" | "later" | "backoff" | "full";

// 1回の回で、GitHub に書いた数。
type Round = { writes: number };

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
 * 2. 知らせは、その実行の後に、同じ PR への実行が push していたら、書かずに `skipped` を書く(`newer_push`)。「PR は変わっていません」が、事実と違うため
 *    関所5: PR を GitHub から読む。PR が開いていて、先頭が、ファクトリーが最後に push したコミットのときだけ進む。違えば、何も投稿せず、`skipped` を書く
 * 3. 知らせは、決まった文(`FAILURE_NOTICE`)を PR の会話に投稿する。本文がないので、次の関所は掛けない
 * 4. 関所1: 既定のブランチと、ファクトリーが push したコミットの、ワークフローを読む。どちらかに、コメントで動くものがあるか、どちらかが読めなければ、本文を外した枠だけを投稿する
 * 5. 中身ごとに、本文を決める。
 *    - 関所2: 本文を、ふつうの文にする(`renderReplyBody`)。外を指す URL があれば、止める(`held`)
 *    - 関所3: この Mac のパスや、画面で打った依頼の文との長い重なりがあれば、止める
 *    - 関所4: 秘密の値の走査にかける。見つかったか、走査できなければ、止める
 * 6. 書く直前に、PR の状態と先頭を、軽い問い合わせで読み直す(`readPullRequestHead`)。関所5と同じ決まりで、違えば、`skipped` を書いて、書かない
 *    投稿の権利を取る(`begin`)。GitHub を呼ぶ前に書くので、結果が分からない呼び出しは、試し直さない
 * 7. 投稿し、結果を記録する。確かに断られたら、数回まで間を空けて試し直す。結果が分からなければ、試し直さない
 *
 * 止めた返信は、自動では試し直さない。GitHub を読めなかったときは、何も記録せず、次の回に回す。
 * 回数の上限に当たったら、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。書き込みで当たったときは、試す回数に数えず、回をすぐに終える。
 * 書き込みは、1回の回に `MAX_WRITES_PER_ROUND` 件までにし、続けて書く2つの間に `WRITE_PAUSE_MS` を置く。上限を超えた分は、次の回に回す。
 * ログには、固定の文と、ID と区分だけを書く。返信の本文と、見つかった値は書かない。
 *
 * @param deps 投稿の記録、PR を読む ports、投稿する ports、ワークフローを読む ports、秘密の値の走査、実行の記録、この Mac の名前、時刻と待ちと ID の ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分の投稿を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createPostGithubReplies(deps: {
  readonly store: ReplyPostStore;
  readonly comments: Pick<
    GithubComments,
    "readPullRequest" | "readPullRequestHead"
  >;
  readonly replies: GithubReplies;
  readonly ciExposure: Pick<CiExposureSource, "readWorkflows">;
  readonly leaks: Pick<LeakScanner, "scanText">;
  readonly runs: Pick<RunRepository, "lastPushedSha" | "pushedAfter">;
  /** 本文に出してはいけない、この Mac のパスとユーザー名。 */
  readonly local: LocalNames;
  readonly clock: Clock;
  /** 続けて書く2つの間の待ち。ミリ秒を渡す。テストは、眠らずに長さだけを控える。 */
  readonly pause: (ms: number) => Promise<void>;
  readonly idGenerator: IdGenerator;
  readonly log: (message: string) => void;
}): PostGithubReplies {
  // 問い合わせの回数の上限に当たったときに、問い合わせを控える時刻(ミリ秒)。
  let backoffUntilMs = 0;
  // 回数の上限以外の理由で、読めなかった依頼の、続けて読めなかった回数と、次に試す時刻(ミリ秒)。メモリだけに持つ。
  // 依頼を、読み切れて終えたら消す。サーバーを起こし直すと、消える。
  const retries = new Map<string, { failures: number; untilMs: number }>();

  // 読めなかった依頼を、続けて読めなかった回数に応じて、間を空けて試し直す。間は、倍に伸び、上限(`READ_RETRY_MAX_MS`)で止まる。
  function retryLater(requestId: string): void {
    const failures = (retries.get(requestId)?.failures ?? 0) + 1;
    const wait = Math.min(
      READ_RETRY_BASE_MS * 2 ** (failures - 1),
      READ_RETRY_MAX_MS,
    );
    retries.set(requestId, {
      failures,
      untilMs: deps.clock.now().getTime() + wait,
    });
  }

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

  // PR が書いてよい状態でなければ、書かない理由を返す。書いてよければ undefined。
  // PR が開いていて、先頭が、ファクトリーが最後に push したコミットのときだけ、書いてよい(関所5)。
  function headStop(
    pullRequest: { readonly state: string; readonly headSha: string },
    request: PostableRequest,
  ):
    "pull_request_closed" | "pull_request_merged" | "head_changed" | undefined {
    if (pullRequest.state === "MERGED") return "pull_request_merged";
    if (pullRequest.state !== "OPEN") return "pull_request_closed";
    const pushed = deps.runs.lastPushedSha(request.originRunId);
    return pushed === null || pullRequest.headSha !== pushed
      ? "head_changed"
      : undefined;
  }

  // 権利を取り、投稿し、結果を書く。権利を取れなければ(記録がある)、何もしない。
  // GitHub を呼んだ後に、結果を書く前に止まると、記録は `posting` のまま残り、結果が分からないものになる。
  // 書く数の上限に達していれば、権利を取らずに、回を終える。2つ目からは、間を空けてから権利を取る。
  async function send(
    request: PostableRequest,
    job: Job,
    round: Round,
    input: {
      readonly text: string;
      readonly destination: Destination;
      readonly pullRequestId: string;
      readonly state: "posted" | "posted_frame_only";
      readonly reason: ReplyPostReason | null;
    },
  ): Promise<Next> {
    if (round.writes >= MAX_WRITES_PER_ROUND) return "full";
    if (round.writes > 0) await deps.pause(WRITE_PAUSE_MS);
    // 権利を取る直前に、PR が今も開いていて、先頭が変わっていないかを、軽い問い合わせで確かめる。
    // 最初に PR を読んでから、ここまでに、間が空く(待ちと、ほかの書き込み)ためである。
    const current = await deps.comments.readPullRequestHead(
      request.repository,
      request.prNumber,
    );
    if (!current.ok) {
      deps.log(
        `Skipped a reply of ${request.repository}#${request.prNumber} for now: could not read the pull request (${current.failure})`,
      );
      return current.failure === "gh_rate_limited" ? "backoff" : "later";
    }
    const stopped =
      current.value === null
        ? "pull_request_unreadable"
        : headStop(current.value, request);
    if (stopped !== undefined) {
      settle(job, "skipped", stopped);
      return "go";
    }
    if (!deps.store.begin(job.target, id(), deps.clock.now())) return "go";
    round.writes += 1;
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
        answer.outcome === "unknown" ? "unknown_outcome" : answer.outcome,
        at,
      );
      if (answer.outcome === "rate_limited") {
        deps.log(
          `Stopped posting to GitHub for a while: a rate limit on the reply of the change request ${request.requestId}`,
        );
        return "backoff";
      }
      deps.log(
        `Could not post a reply of the change request ${request.requestId} to GitHub: ${answer.outcome}`,
      );
      return "go";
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
    return "go";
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
    round: Round,
    context: {
      readonly pullRequestId: string;
      readonly frameOnly: FrameOnly;
      // 画面で打った依頼の文の連なり。依頼ごとに1回だけ作る。
      readonly screenFragments: ReadonlySet<string>;
    },
  ): Promise<Next> {
    const { entry, reply } = job;
    const destination: Destination | undefined =
      entry.kind === "review_comment"
        ? entry.threadNodeId === null
          ? undefined
          : { kind: "thread", threadId: entry.threadNodeId }
        : { kind: "conversation" };
    if (destination === undefined) {
      settle(job, "skipped", "no_thread");
      return "go";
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
        return "go";
      }
      return send(request, job, round, {
        text: frame,
        destination,
        pullRequestId: context.pullRequestId,
        state: "posted_frame_only",
        reason: context.frameOnly,
      });
    }
    const rendered = renderReplyBody(reply.body, request.repository);
    if (rendered.kind === "held") {
      settle(job, "held", rendered.reason);
      return "go";
    }
    const text = composeReply({ ...base, body: rendered.text });
    if (text === undefined) {
      settle(job, "skipped", "no_pushed_commit");
      return "go";
    }
    // 関所3。エスケープの前の文と、投稿する全文の両方を確かめる。
    const checked = [rendered.plain, text];
    if (checked.some((part) => revealsLocalName(part, deps.local))) {
      settle(job, "held", "local_path");
      return "go";
    }
    if (checked.some((part) => copiesText(part, context.screenFragments))) {
      settle(job, "held", "copied_text");
      return "go";
    }
    const leak = await scan(rendered.plain, text);
    if (leak !== undefined) {
      settle(job, "held", leak);
      return "go";
    }
    return send(request, job, round, {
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
    round: Round,
  ): Promise<Next> {
    const plan = planOf(request, deps.clock.now());
    const jobs: readonly Job[] = [...plan.notices, ...plan.entries];
    if (jobs.length === 0) return "go";
    const where = `${request.repository}#${request.prNumber}`;
    // 失敗か中止の知らせは、その実行の後に、同じ PR への実行が push したら、書かない。「PR は変わっていません」が、事実と違うため。
    // 知らせを書けずに待っている間に、次の実行が push することがある。
    if (
      plan.notices.length > 0 &&
      deps.runs.pushedAfter(request.originRunId, request.runId)
    ) {
      settleAll(jobs, "skipped", "newer_push");
      return "go";
    }
    // 関所5。
    const snapshot = await deps.comments.readPullRequest(
      request.repository,
      request.prNumber,
    );
    if (!snapshot.ok) {
      deps.log(
        `Skipped the replies of ${where} for now: could not read the pull request (${snapshot.failure})`,
      );
      return snapshot.failure === "gh_rate_limited" ? "backoff" : "later";
    }
    if (snapshot.value === null) {
      settleAll(jobs, "skipped", "pull_request_unreadable");
      return "go";
    }
    const { pullRequest } = snapshot.value;
    const stopped = headStop(pullRequest, request);
    if (stopped !== undefined) {
      settleAll(jobs, "skipped", stopped);
      return "go";
    }
    // 知らせには本文がないので、関所1から4は要らない。
    if (plan.notices.length > 0) {
      for (const notice of plan.notices) {
        const next = await send(request, notice, round, {
          text: FAILURE_NOTICE,
          destination: { kind: "conversation" },
          pullRequestId: pullRequest.id,
          state: "posted",
          reason: null,
        });
        if (next !== "go") return next;
      }
      return "go";
    }
    // 関所1。既定のブランチと、ファクトリーが push したコミット(PR の先頭)の、両方を読む。
    // コメントで動くかは、PR の先頭のワークフローにも左右される。厳しい方に合わせる。
    const verdicts: ReturnType<typeof judgeCommentWorkflows>[] = [];
    // ここまでで、PR の先頭は、ファクトリーが最後に push したコミットと同じである。
    for (const commit of [undefined, pullRequest.headSha]) {
      const workflows = await deps.ciExposure.readWorkflows(
        request.repository,
        commit,
      );
      if (!workflows.ok) {
        deps.log(
          `Skipped the replies of ${where} for now: could not read the workflows (${workflows.failure})`,
        );
        return workflows.failure === "gh_rate_limited" ? "backoff" : "later";
      }
      verdicts.push(judgeCommentWorkflows(workflows.value));
    }
    const verdict = strictestCommentVerdict(verdicts);
    const frameOnly: FrameOnly =
      verdict === "clear"
        ? null
        : verdict === "comment_workflow"
          ? "comment_workflow"
          : "workflow_unreadable";
    const screenFragments = copyFragments(
      deps.store.screenBodies(request.originRunId),
    );
    for (const job of plan.entries) {
      const next = await postEntry(request, job, round, {
        pullRequestId: pullRequest.id,
        frameOnly,
        screenFragments,
      });
      if (next !== "go") return next;
    }
    return "go";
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
      (requestId) => {
        deps.log(
          `Left out the change request ${requestId}: a stored row is not valid`,
        );
      },
    );
    const round: Round = { writes: 0 };
    for (const request of requests) {
      const hold = retries.get(request.requestId);
      if (hold !== undefined && deps.clock.now().getTime() < hold.untilMs) {
        continue;
      }
      // 1つの依頼の例外で、ほかの依頼の投稿を止めない。例外の文は、本文を含みうるので、ログに書かない。
      // 例外が続く依頼も、間を空けて試し直す。
      const next = await postFor(request, round).catch((): Next => {
        deps.log(
          `Failed to post the replies of the change request ${request.requestId} (${request.repository}#${request.prNumber}); going on with the next request`,
        );
        return "later";
      });
      if (next === "later") retryLater(request.requestId);
      else retries.delete(request.requestId);
      if (next === "backoff") {
        backoffUntilMs = deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS;
      }
      if (next === "backoff" || next === "full") return;
    }
  };
}
