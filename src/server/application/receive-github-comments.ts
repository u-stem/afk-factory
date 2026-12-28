import {
  addEyesReactions,
  newReactionRound,
  type ReactionRound,
} from "@/server/application/add-eyes-reactions";
import { carriedEntries } from "@/server/application/carried-entries";
import type { CommentIntakeHolds } from "@/server/application/comment-intake-holds";
import { commentIntakeOf } from "@/server/application/comment-intake-state";
import { inReviewPullRequests } from "@/server/application/in-review-pull-requests";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type {
  CommentIntakeStore,
  SkippedComment,
} from "@/server/application/ports/comment-intake-store";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { GithubReactions } from "@/server/application/ports/github-reactions";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ReviewPostStore } from "@/server/application/ports/review-post-store";
import type {
  InReviewRun,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { QueryBackoff } from "@/server/application/query-backoff";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import { createRefusedReads } from "@/server/application/refused-reads";
import {
  type ChangeRequest,
  isAutoCiOnly,
  type NewGithubEntry,
} from "@/server/domain/change-request";
import type { CommentHold } from "@/server/domain/comment-intake";
import {
  isInForeignThread,
  isQuiet,
  judgeBody,
  judgeComment,
  judgeContent,
  judgePullRequest,
  keepPositionOfPushedCommit,
  REQUEST_ENTRIES_MAX,
  sortOldestFirst,
  toGithubEntry,
} from "@/server/domain/github-comment";

export type ReceiveGithubComments = () => Promise<void>;

/**
 * GitHub のコメントを、修正依頼として受け取るユースケースを作る。
 *
 * 確認待ちのタスクごとに、PR のコメントを GitHub から読み、受け取ってよいものだけを依頼にする。
 * 受け取ってよいかは、ファクトリーが決める(`judgeComment`、`judgePullRequest`、`judgeBody`)。エージェントには決めさせない。
 *
 * 1つのタスクは、次の順に進める。
 * 1. 画面と CLI からの依頼を挟まずに、修正の実行が上限まで続いていれば、GitHub に問い合わせず、止める
 * 2. PR の印とコメントの印を読む。本文は読まない。読めない、回数の上限に当たった、のどちらかなら、この回は見送る
 * 3. PR が開いていて、ログインしているユーザーが作り、先頭がファクトリーが最後に push したコミットで、読み切れているときだけ進む。先頭が違うか、読み切れていなければ、その印を付けて止める(画面が理由を出す)
 * 4. 印だけで受け取ってよいコメントを選ぶ。記録にあるものは除く。ファクトリーが書いたレビューの指摘の下の返信と、解決済みのスレッドのコメントは、見送ったと記録する。ほかの人も書いたスレッドでも、本人のコメントは選ぶ。ほかの人のコメントは、書いた人の確かめで外れ、本文を読まない
 * 5. 候補のうち一番新しい更新から、静かな時間が過ぎていなければ、この回は待つ
 * 6. 古い順に、並んでいる依頼の空きの数まで、本文と位置を読む。その間に編集されたコメントと、消えたコメントと、GitHub に断られたコメントは、この回は飛ばす。
 *    断られたコメントは、次の回から、ほかの候補の後ろに回す(`createRefusedReads`)。空きをふさがないためである
 *    本文が返らなかったコメントは、数だけをログに残す(本文は書かない)。
 *    本文を読んだ答えで、編集した人と折りたたみを、もう一度確かめる。外れたコメントも、この回は飛ばす
 *    レビューコメントのパスと差分の断片は、ファクトリーが push したコミットに付いたものだけを残す(`keepPositionOfPushedCommit`)。ほかの人が書いたコメントのあるスレッドへの返信は、行の数も同じに残す。そのことは、依頼の中身に記録する(`isInForeignThread`)
 * 7. 本文が空か、ファクトリーの投稿の印で始まるなら、見送ったと記録する。引用の行を含む本文は、そのまま受け取る。見送った本文は、保存もログにも書かない
 * 8. 待ちの後に、受け取りの状態を同期で読み直し、受け取れる状態でなければ、何もしない。受け取れれば、確かめと書き込みを、await を挟まずに行う(`CommentIntakeStore.receive`)。並んでいる依頼があれば足し、なければ新しく作る
 *
 * 修正の実行が動いているタスクは、確認待ちでないので、対象にならない。コメントは、実行が終わった後に拾う。
 * 新しい依頼を作ったときと、ファクトリーが並べた、落ちた CI の修正だけの依頼に足すときは、前の修正の実行が失敗したか中止された依頼のコメントを、先頭に持ち越す(`carriedEntries`)。
 * 回数の上限に当たったときは、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。
 * 新しい依頼を作ったときは、着手の確かめを促す。
 * 依頼にしたコメントには、目(`EYES`)のリアクションをつける(`addEyesReactions`)。受け取ったことを、書いた人に伝えるためである。
 * 依頼を書いて、着手の確かめを促した後に、1回だけ試す。つけられなくても、受け取りは止めない。回数の上限に当たったら、`RATE_LIMIT_BACKOFF_MS` の間、問い合わせない。
 *
 * @param deps 実行、タスク、修正依頼、受け取りの保存先、GitHub のコメントを読む ports、リアクションをつける ports、止めているタスクの置き場、設定、問い合わせを控える時刻の置き場、時刻と ID の ports、着手の確かめを促す関数。
 *   `pause` は、続けてリアクションをつける2つの間の待ち(ミリ秒を渡す)。テストは、眠らずに長さだけを控える。
 *   `log` は、見送った理由の記録。英語の1行を渡す。
 * @returns 1回分の受け取りを流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createReceiveGithubComments(deps: {
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "lastPushedSha" | "pushedShas" | "findById"
  >;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "findQueued" | "listMarksByPullRequest" | "findByRunId"
  >;
  readonly store: CommentIntakeStore;
  /** この PR に、ファクトリーが書いたレビューと行のコメントの ID。それらと、その下の返信を、依頼にしないために読む。 */
  readonly reviewPosts: Pick<ReviewPostStore, "factoryNodeIds">;
  readonly comments: Pick<GithubComments, "readPullRequest" | "readContents">;
  /** 受け取ったコメントに、目のリアクションをつける。 */
  readonly reactions: GithubReactions;
  readonly holds: CommentIntakeHolds;
  /** 人の依頼を挟まない修正の回数の上限を読む。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
  /** 回数の上限に当たったときに、問い合わせを控える時刻の置き場。タスクの詳細が、受け取りを再開する時刻を出すのに読む。 */
  readonly backoff: QueryBackoff;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 新しい依頼を作った後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
  /** 続けてリアクションをつける2つの間の待ち。ミリ秒を渡す。 */
  readonly pause: (ms: number) => Promise<void>;
  readonly log: (message: string) => void;
}): ReceiveGithubComments {
  const refusedReads = createRefusedReads();
  // 1つの PR を受け取る。回数の上限に当たったら `backoff` を返し、残りのタスクも控える。
  async function receiveFor(
    origin: InReviewRun,
    prNumber: number,
    enabledAt: Date,
    reactions: ReactionRound,
  ): Promise<"done" | "backoff"> {
    const item = deps.workItems.findById(origin.workItemId);
    if (item?.status !== "in_review") return "done";
    const queued = deps.changeRequests.findQueued(item.id);
    if (queued !== undefined && queued.originRunId !== origin.id) return "done";
    // 画面と CLI からの依頼を挟まずに、修正の実行が上限まで続いていれば、GitHub に問い合わせない。
    // 先頭が合うかは、GitHub を読んでから決める。
    if (commentIntakeOf(deps, item.id, origin.id, null) === "paused_limit") {
      deps.holds.set(item.id, null);
      return "done";
    }
    const where = `${origin.repository}#${prNumber}`;
    const snapshot = await deps.comments.readPullRequest(
      origin.repository,
      prNumber,
    );
    if (!snapshot.ok) {
      deps.log(
        `Skipped the GitHub comments of ${where}: could not read them (${snapshot.failure})`,
      );
      return snapshot.failure === "gh_rate_limited" ? "backoff" : "done";
    }
    const pullRequest = snapshot.value;
    if (pullRequest === null) {
      deps.log(
        `Skipped the GitHub comments of ${where}: the pull request is not readable`,
      );
      return "done";
    }
    const judged = judgePullRequest(
      pullRequest,
      deps.runs.lastPushedSha(origin.id),
    );
    // 止める理由。先頭が違うことを先に見る。読み切れていないと、受け取るべきコメントを見落とすので、黙って受け取らず、止めて知らせる。
    // 開いていない PR と、ログインしているユーザーが作っていない PR は、受け取りの対象でないので、止めた印を付けない。
    const hold: CommentHold | null = !judged.ok
      ? judged.reason === "head_changed"
        ? "head"
        : null
      : pullRequest.truncated
        ? "overflow"
        : null;
    if (hold !== null && deps.holds.holdOf(item.id) !== hold) {
      deps.log(
        `Paused the GitHub comments of ${where}: ${
          hold === "head"
            ? "the head is not the commit that the factory pushed last"
            : "there are more comments than one round reads"
        }`,
      );
    }
    deps.holds.set(item.id, hold);
    if (hold !== null || !judged.ok) return "done";

    // 印だけで決める。ほかの人のコメントは、ここで外れ、本文を読まない。
    // ファクトリーが書いたレビューと、その指摘の下の返信は、修正の依頼にしない。
    const factoryNodeIds = deps.reviewPosts.factoryNodeIds(
      pullRequest.pullRequest.id,
    );
    const relevant = pullRequest.comments
      .map((meta) => ({
        meta,
        verdict: judgeComment(
          meta,
          pullRequest.viewerId,
          enabledAt,
          factoryNodeIds,
        ).verdict,
      }))
      .filter(({ verdict }) => verdict !== "ignored");
    const seen = deps.store.findSeen(relevant.map(({ meta }) => meta.id));
    const unseen = relevant.filter(({ meta }) => !seen.has(meta.id));
    deps.store.recordSkipped(
      unseen
        .filter(({ verdict }) => verdict !== "candidate")
        .map(({ meta }) => ({ kind: meta.kind, nodeId: meta.id })),
      origin.id,
      deps.clock.now(),
    );
    const candidates = sortOldestFirst(
      unseen
        .filter(({ verdict }) => verdict === "candidate")
        .map(({ meta }) => meta),
    );
    // 続けて書いている途中を、分けて受け取らない。
    if (!isQuiet(candidates, deps.clock.now())) return "done";
    const room =
      REQUEST_ENTRIES_MAX -
      (deps.changeRequests.findQueued(item.id)?.entries.length ?? 0);
    const picked = refusedReads.pick(
      candidates.map(({ id }) => id),
      room,
    );
    const batch = candidates.filter(({ id }) => picked.has(id));
    if (batch.length === 0) return "done";

    const read = await deps.comments.readContents(
      batch.map(({ kind, id }) => ({ kind, id })),
    );
    if (!read.ok) {
      deps.log(
        `Skipped the GitHub comments of ${where}: could not read their text (${read.failure})`,
      );
      return read.failure === "gh_rate_limited" ? "backoff" : "done";
    }
    refusedReads.record(picked, read.value.refused);
    const contents = new Map(
      read.value.contents.map((content) => [content.id, content]),
    );
    // 頼んだのに本文が返らなかったコメントは、消えたか、GitHub に断られたか、形が読めなかったものである。次の回に確かめ直すので、数だけをログに残す。本文は書かない。
    const unreadable = batch.filter((meta) => !contents.has(meta.id)).length;
    if (unreadable > 0) {
      deps.log(
        `Skipped ${unreadable} GitHub comment(s) of ${where}: their text could not be read or parsed`,
      );
    }

    // ここから書き込みまで、await を挟まない。待っている間に、依頼が実行を始めたかもしれない。
    // 待っている間に、受け取りの状態が変わったかもしれない。同期で読み直し、受け取れる状態でなければ、何もしない。
    // 上限は、実行が始まって数が増えると当たり、先頭は、ファクトリーが push すると変わる。
    if (
      commentIntakeOf(
        deps,
        item.id,
        origin.id,
        judgePullRequest(pullRequest, deps.runs.lastPushedSha(origin.id)).ok
          ? null
          : "head",
      ) !== "active"
    ) {
      return "done";
    }
    // パスと差分の断片は、ファクトリーが push したコミットに付いたものだけを残す。
    const pushed = new Set(deps.runs.pushedShas(origin.id));
    const entries: NewGithubEntry[] = [];
    const skipped: SkippedComment[] = [];
    for (const meta of batch) {
      const content = contents.get(meta.id);
      // 消えたコメントと、断られたコメントと、印を読んだ後に編集されたコメントは、記録せずに、次の回に確かめ直す。
      if (
        content === undefined ||
        content.updatedAt.getTime() !== meta.updatedAt.getTime()
      ) {
        continue;
      }
      // 本文を読んだ答えで、編集した人と折りたたみを、もう一度確かめる。外れたコメントは、記録しない。次の回に、印から確かめ直す。
      if (judgeContent(content, pullRequest.viewerId) !== "ok") continue;
      if (judgeBody(content.body) === "ok") {
        const foreign = isInForeignThread(meta, pullRequest.viewerId);
        entries.push(
          toGithubEntry(
            meta,
            keepPositionOfPushedCommit(content, pushed, foreign),
            deps.idGenerator.generate(),
            foreign,
          ),
        );
      } else {
        skipped.push({ kind: meta.kind, nodeId: meta.id });
      }
    }
    deps.store.recordSkipped(skipped, origin.id, deps.clock.now());
    if (entries.length === 0) return "done";
    const outcome = deps.store.receive({
      workItemId: item.id,
      originRunId: origin.id,
      newRequest: {
        id: deps.idGenerator.generate(),
        requestedAt: deps.clock.now(),
      },
      carried: carriesOver(deps.changeRequests.findQueued(item.id))
        ? carriedEntries(deps, item.id, origin.id)
        : [],
      entries,
      maxEntries: REQUEST_ENTRIES_MAX,
      at: deps.clock.now(),
    });
    if (outcome.kind === "created" || outcome.kind === "appended") {
      deps.log(
        `Received ${outcome.nodeIds.length} GitHub comment(s) of ${where} into a change request`,
      );
    }
    if (outcome.kind === "created") deps.onMayStart();
    if (outcome.kind !== "created" && outcome.kind !== "appended")
      return "done";
    // 依頼を書いた後に、依頼にしたコメントへ、受け取ったことを伝える。
    return addEyesReactions(reactions, deps, outcome.nodeIds, where);
  }

  return async () => {
    if (deps.clock.now().getTime() < deps.backoff.untilMs()) return;
    const enabledAt = deps.store.enabledAt(deps.clock.now());
    const pullRequests = inReviewPullRequests(deps.runs.listInReview());
    deps.holds.retain(new Set(pullRequests.map(({ run }) => run.workItemId)));
    // リアクションの数と間は、PR をまたいで、この回ぜんたいで数える。
    const reactions = newReactionRound();
    for (const { run, number } of pullRequests) {
      if ((await receiveFor(run, number, enabledAt, reactions)) === "backoff") {
        deps.backoff.set(deps.clock.now().getTime() + RATE_LIMIT_BACKOFF_MS);
        return;
      }
    }
  };
}

// 受け取るコメントの前に、前の依頼の中身を持ち越すか。新しい依頼と、何も持ち越していない、落ちた CI の修正だけの依頼には、持ち越す。
function carriesOver(queued: ChangeRequest | undefined): boolean {
  return queued === undefined || isAutoCiOnly(queued.entries);
}
