import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubReplies } from "@/server/application/ports/github-replies";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { LeakScanner } from "@/server/application/ports/leak-scanner";
import type { PostTextPreparer } from "@/server/application/ports/post-text-preparer";
import type {
  PostableBodyFinding,
  PostableEntry,
  PostableFinding,
  PostableRequest,
  PostTarget,
  ReplyPostStore,
} from "@/server/application/ports/reply-post-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/receive-github-comments";
import type {
  GithubActor,
  GithubCommentKind,
  GithubPullRequestComments,
} from "@/server/domain/github-comment";
import {
  canRetryPost,
  canRetryResolve,
  composeReply,
  FAILURE_NOTICE,
  type FindingAnswer,
  packFindingAnswers,
  POST_WINDOW_MS,
  replyHead,
  replyLink,
  type ReplyPost,
  type ReplyPostReason,
  resolvesThread,
  STALE_POSTING_MS,
  trustedCommentUrl,
} from "@/server/domain/github-reply";
import { type LocalNames, revealsLocalName } from "@/server/domain/local-names";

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

// 書き込みを進めた後の、続け方。`posted` は、`go` と同じく次に進み、書けたことも伝える。
type Sent = Next | "posted";

// 書く直前の確かめで、書かないと決めた理由。
type StopReason =
  | "pull_request_closed"
  | "pull_request_merged"
  | "head_changed"
  | "pull_request_unreadable";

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
// レビューの指摘への返信と、返信したスレッドの解決。`replyOpen` は、返信を、まだ書いていないか、試し直せること。
type FindingJob = {
  readonly target: PostTarget;
  readonly finding: PostableFinding;
  readonly reply: Reply;
  readonly replyOpen: boolean;
};
// レビューの本文に書いた指摘への返信。スレッドを持たないので、解決はない。同じレビューの指摘は、PR の会話の1つのコメントにまとめて書く。
type BodyJob = {
  readonly target: PostTarget;
  readonly bodyFinding: PostableBodyFinding;
  readonly reply: Reply;
};
type Job = EntryJob | NoticeJob | FindingJob | BodyJob;
// 依頼ごとに、知らせ(失敗か中止の実行)か、中身ごとの返信(成功した実行)のどちらかだけが入る。
type Plan = {
  readonly notices: readonly NoticeJob[];
  readonly entries: readonly EntryJob[];
  readonly findings: readonly FindingJob[];
  readonly bodyFindings: readonly BodyJob[];
};

// 投稿するコメントの種別と、書く先。受け取り記録に書く種別は、書く先で決まる。
type Destination =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "conversation" };

// 結果の記録の対象にならなかったものを数える。
const NO_RESULT = undefined;

/**
 * ファクトリーの返信を、GitHub に投稿するユースケースを作る。
 *
 * 投稿するのは、GitHub のコメントから受け取った中身への返信と、ファクトリーのレビューの指摘への返信と、失敗か中止で終わった依頼への、PR の1つの知らせだけである。
 * レビューの本文に書いた指摘への返信は、スレッドがないので、同じレビューの指摘ごとに、PR の会話の1つのコメントにまとめる。指摘ごとに記録を持つ。
 * 画面と CLI で打った依頼と、その答えは、投稿しない。対象は保存先が決める(`ReplyPostStore.listPostable`)。
 * 投稿は、依頼の実行が終わった後に流す。実行の結果と作業項目の状態は、変えない。
 * 初めて流した時刻(`ReplyPostStore.enabledAt`)より前に終わった実行は、対象にしない。止まっていた間に終わった実行の返信を、後からまとめて投稿しないため。
 *
 * 1つの依頼は、次の順に進める。
 * 1. 結果が成功なら、答えを持つ中身ごとの返信と、レビューの指摘ごとの返信を、失敗か中止なら、依頼ごとの知らせを、投稿の対象にする。記録が終わった(試し直せない)ものは除く
 * 2. 知らせは、その実行の後に、同じ PR への実行が push していたら、書かずに `skipped` を書く(`newer_push`)。「PR は変わっていません」が、事実と違うため
 *    関所5: PR を GitHub から読む。PR が開いていて、先頭が、ファクトリーが最後に push したコミットのときだけ進む。違えば、何も投稿せず、`skipped` を書く
 * 3. 知らせは、決まった文(`FAILURE_NOTICE`)を PR の会話に投稿する。本文がないので、次の関所は掛けない
 * 4. 中身ごとに、本文を決める。
 *    - 本文を、書く文にする(`PostTextPreparer.prepare`)。エージェントの Markdown を、そのまま書く。書き換えるものは、`docs/factory/pipeline.md` の「レビューの投稿」の本文の項に挙げた、決まったものだけである
 *    - 関所3: 書き換えが落ち着かないか、組み立てた全文に、コードの外の `@名前` が残れば、止める(`mention_found`)。最後の網である
 *    - 関所3の2: 書き換えても、この Mac のパスかユーザー名が残れば、止める(`local_path`)
 *    - 関所4: 秘密の値の走査にかける。見つかったか、走査できなければ、止める
 * 5. 書く直前に、PR の状態と先頭を、軽い問い合わせで読み直す(`readPullRequestHead`)。関所5と同じ決まりで、違えば、`skipped` を書いて、書かない
 *    投稿の権利を取る(`beginAll`)。GitHub を呼ぶ前に書くので、結果が分からない呼び出しは、試し直さない
 * 6. 投稿し、結果を記録する。確かに断られたら、数回まで間を空けて試し直す。結果が分からなければ、試し直さない
 *
 * 止めた返信は、自動では試し直さない。GitHub を読めなかったときは、何も記録せず、次の回に回す。
 * 回数の上限に当たったら、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。書き込みで当たったときは、試す回数に数えず、回をすぐに終える。
 * 書き込みは、1回の回に `MAX_WRITES_PER_ROUND` 件までにし、続けて書く2つの間に `WRITE_PAUSE_MS` を置く。上限を超えた分は、次の回に回す。
 * ログには、固定の文と、ID と区分だけを書く。返信の本文と、見つかった値は書かない。
 *
 * @param deps 投稿の記録、PR を読む ports、投稿する ports、秘密の値の走査、実行の記録、この Mac の名前、時刻と待ちと ID の ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分の投稿を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createPostGithubReplies(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: ReplyPostStore;
  readonly comments: Pick<
    GithubComments,
    "readPullRequest" | "readPullRequestHead"
  >;
  readonly replies: GithubReplies;
  readonly leaks: Pick<LeakScanner, "scanText">;
  readonly runs: Pick<RunRepository, "lastPushedSha" | "pushedAfter">;
  /** 本文に出してはいけない、この Mac のパスとユーザー名。 */
  readonly local: LocalNames;
  /** エージェントの Markdown を、GitHub に書く文にする。 */
  readonly markdown: PostTextPreparer;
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

  // 失敗か中止の知らせに、GitHub を呼ばずに決めた結果を書く。
  function settleNewerPush(jobs: readonly Job[]): void {
    for (const job of jobs) settle(job, "skipped", "newer_push");
  }

  // 関所5で書かないと決めた結果を、すべての対象に書く。
  // 返信を書き終えて、スレッドの解決だけが残っている指摘は、返信の記録を書き換えられないので、解決のほうに書く。
  function settleStopped(jobs: readonly Job[], reason: StopReason): void {
    for (const job of jobs) {
      if ("finding" in job && !job.replyOpen) {
        deps.store.skipResolve(job.finding.id, reason, deps.clock.now());
        deps.log(
          `Did not resolve a thread of the change request ${job.target.requestId}: skipped (${reason})`,
        );
      } else {
        settle(job, "skipped", reason);
      }
    }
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

  // 書く前の確かめ。書く数の上限と、間と、PR の今の状態を見る。書いてよければ undefined を返す。
  // 書く数の上限に達していれば、回を終える。2つ目からは、間を空ける。
  // 直前に、PR が今も開いていて、先頭が変わっていないかを、軽い問い合わせで確かめる。
  // 最初に PR を読んでから、ここまでに、間が空く(待ちと、ほかの書き込み)ためである。
  // 書かないと決めたときは、`stop` に理由を渡して、`go` を返す。
  async function guardWrite(
    request: PostableRequest,
    round: Round,
    stop: (reason: StopReason) => void,
  ): Promise<Next | undefined> {
    if (round.writes >= MAX_WRITES_PER_ROUND) return "full";
    if (round.writes > 0) await deps.pause(WRITE_PAUSE_MS);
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
    if (stopped === undefined) return undefined;
    stop(stopped);
    return "go";
  }

  // 権利を取り、投稿し、結果を書く。権利を取れなければ(記録がある)、何もしない。
  // 1つのコメントに、複数の対象を含めてよい(`jobs`)。対象ごとに記録を持ち、権利を取り、同じ結果を書く。1回の書き込みに数える。
  // 権利は、すべての対象について、1つのトランザクションで取る(`beginAll`)。1つでも取れなければ、書かず、何も記録しない。含めた対象を、記録できないためである。
  // GitHub を呼んだ後に、結果を書く前に止まると、記録は `posting` のまま残り、結果が分からないものになる。
  // 書く前の確かめ(`guardWrite`)を通ってから、権利を取る。
  async function send(
    request: PostableRequest,
    jobs: readonly Job[],
    round: Round,
    input: {
      readonly text: string;
      readonly destination: Destination;
      readonly pullRequestId: string;
    },
  ): Promise<Sent> {
    const guard = await guardWrite(request, round, (reason) => {
      for (const job of jobs) settle(job, "skipped", reason);
    });
    if (guard !== undefined) return guard;
    const starts = jobs.map((job) => ({ target: job.target, id: id() }));
    if (!deps.store.beginAll(starts, deps.clock.now())) return "go";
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
      for (const job of jobs) {
        deps.store.fail(
          job.target,
          answer.outcome === "unknown" ? "unknown_outcome" : answer.outcome,
          at,
        );
      }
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
    for (const job of jobs) {
      deps.store.complete(
        job.target,
        {
          nodeId: answer.comment.nodeId,
          url: trustedCommentUrl(answer.comment.url, request.repository),
          kind,
          originRunId: request.originRunId,
        },
        at,
      );
    }
    deps.log(
      `Posted a reply of the change request ${request.requestId} to ${request.repository}#${request.prNumber}`,
    );
    return "posted";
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

  // 中身1件への返信を投稿する。返信先を決めて、本文の関所(`postBody`)に進む。
  async function postEntry(
    request: PostableRequest,
    job: EntryJob,
    round: Round,
    context: {
      readonly pullRequestId: string;
    },
  ): Promise<Sent> {
    const { entry } = job;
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
    return postBody(request, job, round, {
      destination,
      link: replyLink({
        repository: request.repository,
        prNumber: request.prNumber,
        kind: entry.kind,
        databaseId: entry.databaseId,
      }),
      pullRequestId: context.pullRequestId,
    });
  }

  // 返信の本文を決めて、投稿する。関所2から4を通ったものだけを、本文つきで投稿する。
  async function postBody(
    request: PostableRequest,
    job: EntryJob | FindingJob,
    round: Round,
    input: {
      readonly destination: Destination;
      /** 返信先のコメントの URL。スレッドに返す返信は、リンクを持たない。 */
      readonly link: string | null;
      readonly pullRequestId: string;
    },
  ): Promise<Sent> {
    const { reply } = job;
    const base = {
      kind: reply.kind,
      commitSha: request.pushedSha,
      replyLink: input.link,
    };
    const prepared = deps.markdown.prepare(reply.body, deps.local);
    const body = prepared.text;
    const text = composeReply({ ...base, body });
    if (text === undefined) {
      settle(job, "skipped", "no_pushed_commit");
      return "go";
    }
    // 関所3。書き換えが落ち着かなかった文は、止める。
    // 枠の行は、ファクトリーが書く固定の文で、宛先を含まない。本文は、枠の行と空行で離れ、閉じた囲みだけを持つ。
    // HTML は文字にし、`![` は `\![` にし、枠の印と同じラベルの定義は文字にする。だから、本文は、枠の行の読み方を変えない。
    if (!prepared.settled) {
      settle(job, "held", "mention_found");
      return "go";
    }
    // 関所3の2。この Mac のフォルダは、書き換えた。それでも、この Mac の名前が残るときは、止める。
    if (revealsLocalName(text, deps.local)) {
      settle(job, "held", "local_path");
      return "go";
    }
    const leak = await scan(body, text);
    if (leak !== undefined) {
      settle(job, "held", leak);
      return "go";
    }
    return send(request, [job], round, {
      text,
      destination: input.destination,
      pullRequestId: input.pullRequestId,
    });
  }

  // 返信したスレッドを、解決するか。直したと答えて、この実行がコミットを push していて、まだ解決していないか、試し直せるとき。
  function wantsResolve(
    request: PostableRequest,
    finding: PostableFinding,
    reply: Reply,
    now: Date,
  ): boolean {
    return (
      resolvesThread(reply.kind, request.pushedSha) &&
      (finding.resolve === null || canRetryResolve(finding.resolve, now))
    );
  }

  // 投稿する対象を決める。成功した実行は、答えを持つ中身とレビューの指摘ごとに。失敗か中止の実行は、依頼ごとの知らせ。
  // 記録が終わっていて、試し直せないものは、対象にしない。
  // 失敗か中止の知らせは、GitHub のコメントを含む依頼だけに書く。レビューの指摘だけの依頼には、何も書かない。
  function planOf(request: PostableRequest, now: Date): Plan {
    const open = (post: ReplyPost | null): boolean =>
      post === null || canRetryPost(post, now);
    if (request.result !== "succeeded") {
      return {
        notices:
          request.entries.length > 0 && open(request.notice)
            ? [{ target: { requestId: request.requestId, entryId: null } }]
            : [],
        entries: [],
        findings: [],
        bodyFindings: [],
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
      // 返信を書き終えたものも、スレッドの解決が残っていれば、対象にする。
      findings: request.findings.flatMap((finding): FindingJob[] => {
        const { reply } = finding;
        if (reply === null) return [];
        const replyOpen = open(finding.post);
        const resolveOpen =
          finding.post?.state === "posted" &&
          wantsResolve(request, finding, reply, now);
        return replyOpen || resolveOpen
          ? [
              {
                target: { requestId: request.requestId, entryId: finding.id },
                finding,
                reply,
                replyOpen,
              },
            ]
          : [];
      }),
      bodyFindings: request.bodyFindings.flatMap((bodyFinding): BodyJob[] => {
        const { reply } = bodyFinding;
        return reply !== null && open(bodyFinding.post)
          ? [
              {
                target: {
                  requestId: request.requestId,
                  entryId: bodyFinding.id,
                },
                bodyFinding,
                reply,
              },
            ]
          : [];
      }),
    };
  }

  // レビューの本文に書いた指摘への返信を、投稿する。同じレビューの指摘ごとに、PR の会話に1つのコメントにまとめる。
  // まとめるのは、書く対象(記録がなく、試し直せるもの)だけである。書き終えた指摘は、含めない。
  async function postBodyFindings(
    request: PostableRequest,
    jobs: readonly BodyJob[],
    round: Round,
    context: { readonly pullRequestId: string },
  ): Promise<Next> {
    const byReview = Map.groupBy(jobs, (job) => job.bodyFinding.reviewRunId);
    for (const group of byReview.values()) {
      const next = await postBundle(request, group, round, context);
      if (next !== "go") return next;
    }
    return "go";
  }

  // 1つのレビューの、本文に書いた指摘への返信を、報告の並びで1つにまとめて、投稿する。
  // 直したと答えて、コミットがない指摘は、その指摘だけ書かない(`no_pushed_commit`)。ほかは、書く。
  // 題と本文は、書く文にする。書き換えが落ち着かなかった指摘は、その指摘だけを止める。
  // 組み立てた全文を、関所に通す。全文を見る関所(この Mac の名前、秘密の値の走査、書く直前の確かめ)が止めたときは、そのコメントに含めた指摘すべてに、同じ結果を書く。
  // 長さが上限を超えるときは、報告の並びのまま、少ない数のコメントに分ける(`packFindingAnswers`)。
  async function postBundle(
    request: PostableRequest,
    group: readonly BodyJob[],
    round: Round,
    context: { readonly pullRequestId: string },
  ): Promise<Next> {
    const ordered = group.toSorted(
      (a, b) => a.bodyFinding.findingIndex - b.bodyFinding.findingIndex,
    );
    const writable = ordered.flatMap((job) => {
      const head = replyHead(job.reply.kind, request.pushedSha);
      if (head === undefined) {
        settle(job, "skipped", "no_pushed_commit");
        return [];
      }
      return [{ job, head }];
    });
    const rewritten = writable.map(({ job, head }) => ({
      job,
      head,
      title: deps.markdown.prepare(job.bodyFinding.title, deps.local, "inline"),
      body: deps.markdown.prepare(job.reply.body, deps.local),
    }));
    // 関所3。書き換えが落ち着かなかった題か答えを持つ指摘だけを、止める。ほかの指摘は、まとめて書く。
    const prepared = rewritten.filter(({ job, title, body }) => {
      if (title.settled && body.settled) return true;
      settle(job, "held", "mention_found");
      return false;
    });
    const answers = prepared.map(
      ({ job, head, title, body }): FindingAnswer => ({
        id: job.bodyFinding.id,
        label: job.bodyFinding.label,
        title: title.text,
        head,
        body: body.text,
      }),
    );
    const databaseId = ordered[0]?.bodyFinding.reviewDatabaseId ?? null;
    const reviewLink =
      databaseId === null
        ? null
        : replyLink({
            repository: request.repository,
            prNumber: request.prNumber,
            kind: "review",
            databaseId,
          });
    for (const comment of packFindingAnswers({ reviewLink, answers })) {
      const included = prepared.filter(({ job }) =>
        comment.ids.includes(job.bodyFinding.id),
      );
      const next = await postComment(
        request,
        included.map(({ job }) => job),
        round,
        {
          text: comment.text,
          titles: included.map(({ title }) => title.text),
          pullRequestId: context.pullRequestId,
        },
      );
      if (next !== "go" && next !== "posted") return next;
    }
    return "go";
  }

  // 組み立てたコメントの全文を関所に通して、PR の会話に投稿する。止めたときは、含めた指摘すべてに、同じ結果を書く。
  async function postComment(
    request: PostableRequest,
    jobs: readonly BodyJob[],
    round: Round,
    input: {
      readonly text: string;
      readonly titles: readonly string[];
      readonly pullRequestId: string;
    },
  ): Promise<Sent> {
    // 関所3の2。この Mac の名前が残るときは、止める。
    if (revealsLocalName(input.text, deps.local)) {
      for (const job of jobs) settle(job, "held", "local_path");
      return "go";
    }
    const leak = await scan(input.titles.join("\n"), input.text);
    if (leak !== undefined) {
      for (const job of jobs) settle(job, "held", leak);
      return "go";
    }
    return send(request, jobs, round, {
      text: input.text,
      destination: { kind: "conversation" },
      pullRequestId: input.pullRequestId,
    });
  }

  // レビューの指摘1件への返信を投稿し、直したと答えたものは、スレッドを解決する。
  // 返信先のスレッドは、読んだ PR の中から、行のコメントの ID で見つける。本文は見ない。
  async function postFinding(
    request: PostableRequest,
    job: FindingJob,
    round: Round,
    context: {
      readonly pullRequestId: string;
      readonly snapshot: GithubPullRequestComments;
    },
  ): Promise<Next> {
    const { finding, reply, replyOpen } = job;
    if (finding.commentNodeId === null) {
      // 行のコメントに結べない指摘は、返信しない。そう記録する。
      settle(job, "skipped", "no_thread");
      return "go";
    }
    const thread =
      context.snapshot.comments.find(
        (comment) =>
          comment.kind === "review_comment" &&
          comment.id === finding.commentNodeId &&
          comment.thread?.rootId === finding.commentNodeId,
      )?.thread ?? undefined;
    // 読み切れていないときは、スレッドがないとは言えない。次の回に読み直す。
    if (thread === undefined && context.snapshot.truncated) return "later";
    if (replyOpen) {
      if (thread === undefined) {
        settle(job, "skipped", "no_thread");
        return "go";
      }
      const sent = await postBody(request, job, round, {
        destination: { kind: "thread", threadId: thread.id },
        link: null,
        pullRequestId: context.pullRequestId,
      });
      if (sent !== "posted") return sent;
    }
    // 返信を書き終えた。解決は、直したと答えて、コミットを push したものだけである。
    if (!wantsResolve(request, finding, reply, deps.clock.now())) return "go";
    return resolveThread(
      request,
      job,
      round,
      thread,
      context.snapshot.viewerId,
    );
  }

  // 返信したスレッドを解決する。解決済みと、消えたスレッドは、書かずに、済んだことにする。
  // 解決は、重ねても何も変わらないので、結果が分からなくても、確かに断られたときと同じ決まりで、試し直す。
  // 失敗しても、実行の結果は変えない。
  async function resolveThread(
    request: PostableRequest,
    job: FindingJob,
    round: Round,
    thread:
      | {
          readonly id: string;
          readonly resolved: boolean;
          readonly authors: readonly GithubActor[];
        }
      | undefined,
    viewerId: string,
  ): Promise<Next> {
    const entryId = job.finding.id;
    if (thread === undefined) {
      deps.store.completeResolve(entryId, "thread_gone", deps.clock.now());
      return "go";
    }
    if (thread.resolved) {
      deps.store.completeResolve(entryId, "already_resolved", deps.clock.now());
      return "go";
    }
    // ほかの人が書いたスレッドは、解決しない。解決済みのスレッドの返信は、再レビューのきっかけから外れるので、人の異論が埋もれないようにする。
    if (
      thread.authors.some(
        (author) => author.kind !== "user" || author.id !== viewerId,
      )
    ) {
      deps.store.skipResolve(entryId, "thread_has_replies", deps.clock.now());
      deps.log(
        `Did not resolve a thread of the change request ${request.requestId}: skipped (thread_has_replies)`,
      );
      return "go";
    }
    const guard = await guardWrite(request, round, (reason) => {
      deps.store.skipResolve(entryId, reason, deps.clock.now());
      deps.log(
        `Did not resolve a thread of the change request ${request.requestId}: skipped (${reason})`,
      );
    });
    if (guard !== undefined) return guard;
    round.writes += 1;
    const answer = await deps.replies.resolveThread({ threadId: thread.id });
    const at = deps.clock.now();
    if (answer.ok) {
      deps.store.completeResolve(entryId, null, at);
      deps.log(
        `Resolved a thread of the change request ${request.requestId} on ${request.repository}#${request.prNumber}`,
      );
      return "go";
    }
    if (answer.outcome === "gone") {
      deps.store.completeResolve(entryId, "thread_gone", at);
      return "go";
    }
    deps.store.failResolve(
      entryId,
      answer.outcome === "unknown" ? "unknown_outcome" : answer.outcome,
      at,
    );
    if (answer.outcome === "rate_limited") {
      deps.log(
        `Stopped posting to GitHub for a while: a rate limit on resolving a thread of the change request ${request.requestId}`,
      );
      return "backoff";
    }
    deps.log(
      `Could not resolve a thread of the change request ${request.requestId}: ${answer.outcome}`,
    );
    return "go";
  }

  async function postFor(
    request: PostableRequest,
    round: Round,
  ): Promise<Next> {
    const plan = planOf(request, deps.clock.now());
    // 指摘への返信は、「PR のレビュー」が入っていて、「レビューの投稿」が入っているか、指摘を書いたレビューを人が頼んで書いた間だけ書く。
    // 人が頼んだレビューは、「レビューの投稿」が切れていても書かれるので、その指摘への返信も書く。それ以外は、切れている間は、何も書かず、記録もしない。
    const { pullRequestReview, pullRequestReviewPosting } = deps.settings.get();
    const findings = pullRequestReview
      ? plan.findings.filter(
          (job) => pullRequestReviewPosting || job.finding.reviewPostRequested,
        )
      : [];
    const bodyFindings = pullRequestReview
      ? plan.bodyFindings.filter(
          (job) =>
            pullRequestReviewPosting || job.bodyFinding.reviewPostRequested,
        )
      : [];
    const jobs: readonly Job[] = [
      ...plan.notices,
      ...plan.entries,
      ...findings,
      ...bodyFindings,
    ];
    if (jobs.length === 0) return "go";
    const where = `${request.repository}#${request.prNumber}`;
    // 失敗か中止の知らせは、その実行の後に、同じ PR への実行が push したら、書かない。「PR は変わっていません」が、事実と違うため。
    // 知らせを書けずに待っている間に、次の実行が push することがある。
    if (
      plan.notices.length > 0 &&
      deps.runs.pushedAfter(request.originRunId, request.runId)
    ) {
      settleNewerPush(jobs);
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
      settleStopped(jobs, "pull_request_unreadable");
      return "go";
    }
    const { pullRequest } = snapshot.value;
    const stopped = headStop(pullRequest, request);
    if (stopped !== undefined) {
      settleStopped(jobs, stopped);
      return "go";
    }
    // 知らせには本文がないので、本文の関所は要らない。
    if (plan.notices.length > 0) {
      for (const notice of plan.notices) {
        const next = await send(request, [notice], round, {
          text: FAILURE_NOTICE,
          destination: { kind: "conversation" },
          pullRequestId: pullRequest.id,
        });
        if (next !== "go" && next !== "posted") return next;
      }
      return "go";
    }
    for (const job of plan.entries) {
      const next = await postEntry(request, job, round, {
        pullRequestId: pullRequest.id,
      });
      if (next !== "go" && next !== "posted") return next;
    }
    // スレッドを探すために、コメントを読み切れていなければ(`later`)、その回は、残りのスレッドを飛ばす。
    // 本文に書いた指摘への返信は、スレッドを探さないので、続けて書く。回数の上限や、書く数の上限は、回を終える。
    let threads: Next = "go";
    for (const job of findings) {
      const next = await postFinding(request, job, round, {
        pullRequestId: pullRequest.id,
        snapshot: snapshot.value,
      });
      if (next === "later") {
        threads = next;
        break;
      }
      if (next !== "go") return next;
    }
    const bodies = await postBodyFindings(request, bodyFindings, round, {
      pullRequestId: pullRequest.id,
    });
    return bodies === "go" ? threads : bodies;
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
