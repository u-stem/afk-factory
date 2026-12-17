import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import type {
  HeldRequest,
  PostableBodyFinding,
  PostableEntry,
  PostableFinding,
  PostableRequest,
  PostTarget,
  RecordedPost,
  ReplyPostStore,
} from "@/server/application/ports/reply-post-store";
import {
  GITHUB_ENTRY_KINDS,
  isChangeRequestReplyKind,
} from "@/server/domain/change-request";
import {
  type GithubCommentDisposition,
  type GithubCommentKind,
} from "@/server/domain/github-comment";
import {
  isReplyPostReason,
  isReplyPostState,
  isThreadResolveReason,
  isThreadResolveState,
  type ReplyPost,
  type ReplyPostState,
  type ThreadResolve,
} from "@/server/domain/github-reply";
import {
  attemptsAfterBegin,
  attemptsAfterPostFailure,
  resolveFailureCount,
} from "@/server/domain/post-attempt";
import {
  canBeginReplyPost,
  canSettleReplyPost,
  recordedStates,
  REPLY_POST_TRANSITIONS,
  THREAD_RESOLVE_TRANSITIONS,
  type ThreadResolveTarget,
} from "@/server/domain/post-transition";
import { isFindingLabel } from "@/server/domain/pull-request-review";
import { toInlineFindings } from "@/server/infrastructure/db/inline-findings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubComments,
  githubPosts,
  pullRequestReviewComments,
  pullRequestReviewPosts,
  pullRequestReviews,
  replyPosting,
  reviewFindingHandoffs,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { isLatestRunOfItem } from "@/server/infrastructure/db/sqlite-run-repository";

// GitHub のコメントから受け取った中身の種別。画面と CLI で打った中身と、ファクトリーが並べた中身を、投稿の候補にしないための絞り込みである。
const GITHUB_KINDS: readonly GithubCommentKind[] = GITHUB_ENTRY_KINDS;

// 投稿の候補にする実行の結果。
const ENDED = ["succeeded", "failed", "canceled"] as const;

const FACTORY_POSTED: GithubCommentDisposition = "factory_posted";

// 設定の行の `id`。1 行だけを持つので、常にこの値にする。
const POSTING_ID = 1;

type PostRow = typeof githubPosts.$inferSelect;

// 状態と理由は DB では検査しない文字列なので、読み戻すときに確かめる。
function toPost(row: PostRow): ReplyPost {
  if (!isReplyPostState(row.state)) {
    throw new Error(`Invalid github post row ${row.id}: state invalid_value`);
  }
  if (row.reason !== null && !isReplyPostReason(row.reason)) {
    throw new Error(`Invalid github post row ${row.id}: reason invalid_value`);
  }
  return {
    state: row.state,
    reason: row.reason,
    attempts: row.attempts,
    url: row.commentUrl,
    updatedAt: row.updatedAt,
  };
}

// 解決の結果の列を読み戻す。状態の列が NULL なら、まだ試していない。
function toResolve(row: PostRow): ThreadResolve | null {
  const { resolveState, resolveReason, resolveUpdatedAt } = row;
  if (resolveState === null) return null;
  if (
    !isThreadResolveState(resolveState) ||
    (resolveReason !== null && !isThreadResolveReason(resolveReason)) ||
    resolveUpdatedAt === null
  ) {
    throw new Error(`Invalid github post row ${row.id}: resolve invalid_value`);
  }
  return {
    state: resolveState,
    reason: resolveReason,
    attempts: row.resolveAttempts,
    updatedAt: resolveUpdatedAt,
  };
}

// 中身の行の、答えの2つの列を読み戻す。両方が NULL なら、まだ答えていない。片方だけ NULL の行と、知らない種別は、正しくない行として扱う。
function toReply(
  row: typeof changeRequestEntries.$inferSelect,
): PostableEntry["reply"] {
  const { replyKind, replyBody } = row;
  if (replyKind === null && replyBody === null) return null;
  if (
    replyKind === null ||
    replyBody === null ||
    !isChangeRequestReplyKind(replyKind)
  ) {
    throw new Error(
      `Invalid change request entry row ${row.id}: reply invalid_value`,
    );
  }
  return { kind: replyKind, body: replyBody };
}

// 対象の行の条件。依頼ごとの知らせは、中身の ID が NULL の行である。
function targetOf(target: PostTarget) {
  return and(
    eq(githubPosts.changeRequestId, target.requestId),
    target.entryId === null
      ? isNull(githubPosts.entryId)
      : eq(githubPosts.entryId, target.entryId),
  );
}

type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

function findPost(tx: Transaction, target: PostTarget): PostRow | undefined {
  return tx.select().from(githubPosts).where(targetOf(target)).get();
}

// 書き換える列。値は、そのまま書くか、SQL の式で書く。
type PostChanges = {
  readonly [Column in keyof typeof githubPosts.$inferInsert]?:
    (typeof githubPosts.$inferInsert)[Column] | SQL;
};

// 依頼の作業項目が、消されていないか。依頼がなければ、消されているものとして扱う。
function itemIsAlive(tx: Transaction, requestId: string): boolean {
  const item = tx
    .select({ deletedAt: workItems.deletedAt })
    .from(changeRequests)
    .innerJoin(workItems, eq(workItems.id, changeRequests.workItemId))
    .where(eq(changeRequests.id, requestId))
    .get();
  return item !== undefined && item.deletedAt === null;
}

// 結果を書く行の条件。動きの出発点の状態(`from`)の行に限る。
function inStates(from: readonly string[]) {
  return inArray(githubPosts.state, [...from]);
}

// 結果を書く行が、なかったときの例外。結果を書く先がない。
function noPostInProgress(target: PostTarget): Error {
  return new Error(
    `No post in progress for the change request ${target.requestId}`,
  );
}

// 結果を書く行を、書いてよい状態(`from`)の行に限って更新する。なければ、例外を投げる。
function updatePosting(
  tx: Transaction,
  target: PostTarget,
  from: readonly string[],
  changes: PostChanges,
): void {
  const updated = tx
    .update(githubPosts)
    .set(changes)
    .where(and(targetOf(target), inStates(from)))
    .returning({ id: githubPosts.id })
    .all();
  if (updated.length === 0) throw noPostInProgress(target);
}

// レビューの指摘の中身の種別。
const FINDING_KIND = "review_finding";

type FindingThread = {
  readonly commentNodeId: string | null;
  readonly postRequested: boolean;
};

// レビューの本文に書いた指摘の、出どころ。`label` は、DB の列のままの文字列で、読み戻すときに確かめる。
type BodyOrigin = {
  readonly reviewRunId: string;
  readonly findingIndex: number;
  readonly label: string;
  readonly title: string;
  readonly reviewDatabaseId: number | null;
  readonly postRequested: boolean;
};

// 指摘の出どころの行と、指摘を書いたレビューの投稿(送ったものだけ)を読む。
// レビューの投稿の行は、行のコメントごとに1行ずつ並ぶ。レビューの実行の ID で、まとめる。
function findingOrigins(
  db: AppDatabase,
  entries: readonly (typeof changeRequestEntries.$inferSelect)[],
) {
  if (entries.length === 0) return undefined;
  const handoffs = db
    .select()
    .from(reviewFindingHandoffs)
    .where(
      inArray(
        reviewFindingHandoffs.entryId,
        entries.map((entry) => entry.id),
      ),
    )
    .all();
  const reviewRunIds = handoffs.flatMap((handoff) =>
    handoff.reviewRunId === null ? [] : [handoff.reviewRunId],
  );
  const reviews =
    reviewRunIds.length === 0
      ? []
      : db
          .select({
            runId: pullRequestReviews.runId,
            commentsRead: pullRequestReviewPosts.commentsRead,
            postRequestedAt: pullRequestReviews.postRequestedAt,
            inline: pullRequestReviewPosts.inlineFindings,
            reviewDatabaseId: pullRequestReviewPosts.githubReviewId,
            nodeId: pullRequestReviewComments.githubNodeId,
            findingIndex: pullRequestReviewComments.findingIndex,
          })
          .from(pullRequestReviews)
          .innerJoin(
            pullRequestReviewPosts,
            eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
          )
          .leftJoin(
            pullRequestReviewComments,
            eq(pullRequestReviewComments.postId, pullRequestReviewPosts.id),
          )
          .where(
            and(
              inArray(pullRequestReviews.runId, reviewRunIds),
              eq(pullRequestReviewPosts.state, "posted"),
            ),
          )
          .all();
  return { handoffs, reviewOf: Map.groupBy(reviews, (row) => row.runId) };
}

type FindingOrigins = NonNullable<ReturnType<typeof findingOrigins>>;

// 返信の候補になる、レビューの指摘の中身から、返信先の行のコメントを引く。
// 返すのは、行のコメントを持つはずの指摘だけである。次の指摘は、返さない。
// - PR 全体への指摘(パスがない)。レビューの本文に書くので、スレッドを持たない
// - レビューを GitHub に書いていない(投稿の記録がないか、送っていない)。書く前に、返信しない
// - 行のコメントを、まだ読み戻し終えていない。結べるかが決まるまで待つ
// - 控えがあり、控えに含まれない指摘。行のコメントにせず、レビューの本文に書いた
// 行のコメントに結べなかった指摘は、`commentNodeId` が null である。控えを持たない前のレビューも含む。
function findingThreads(
  origins: FindingOrigins | undefined,
): ReadonlyMap<string, FindingThread> {
  if (origins === undefined) return new Map();
  const { handoffs, reviewOf } = origins;
  return new Map(
    handoffs.flatMap((handoff): (readonly [string, FindingThread])[] => {
      if (handoff.path === null) return [];
      // レビューの項目を完全に消した後。返信先を引けないので、返信しないと記録する。
      if (handoff.reviewRunId === null) {
        return [
          [handoff.entryId, { commentNodeId: null, postRequested: false }],
        ];
      }
      const rows = reviewOf.get(handoff.reviewRunId) ?? [];
      const [first] = rows;
      if (first === undefined || !first.commentsRead) return [];
      const plan = toInlineFindings(first.inline);
      if (
        plan !== null &&
        !plan.some((placed) => placed.index === handoff.findingIndex)
      ) {
        return [];
      }
      const commentOf = new Map(
        rows.flatMap((row) =>
          row.findingIndex !== null && row.nodeId !== null
            ? [[row.findingIndex, row.nodeId] as const]
            : [],
        ),
      );
      return [
        [
          handoff.entryId,
          {
            commentNodeId: commentOf.get(handoff.findingIndex) ?? null,
            // 投稿の記録は、送った(`posted`)ものだけを読んでいる。
            postRequested: first.postRequestedAt !== null,
          },
        ],
      ];
    }),
  );
}

// 返信の候補になる、レビューの本文に書いた指摘の出どころを引く。返すのは、次の指摘だけである。
// - PR 全体への指摘(パスがない)。いつも、本文に書く
// - 控えがあり、控えに含まれない指摘。行のコメントにせず、本文に書いた
// どちらも、レビューを GitHub に送って(`posted`)いるときだけである。送っていないか、下書きか、記録がなければ、書く前に、返信しない。
// 行のコメントを読み戻し終えているかは、問わない。本文に書いた指摘は、読み戻しに関わらない。
// 控えを持たない前のレビューの、パスがある指摘は、本文に書いたか分からないので、返さない。
// レビューの項目を完全に消した後は、レビューを指せないので、返さない。
function bodyOrigins(
  origins: FindingOrigins | undefined,
): ReadonlyMap<string, BodyOrigin> {
  if (origins === undefined) return new Map();
  const { handoffs, reviewOf } = origins;
  return new Map(
    handoffs.flatMap((handoff): (readonly [string, BodyOrigin])[] => {
      if (handoff.reviewRunId === null) return [];
      const [first] = reviewOf.get(handoff.reviewRunId) ?? [];
      if (first === undefined) return [];
      if (handoff.path !== null) {
        const plan = toInlineFindings(first.inline);
        if (
          plan === null ||
          plan.some((placed) => placed.index === handoff.findingIndex)
        ) {
          return [];
        }
      }
      return [
        [
          handoff.entryId,
          {
            reviewRunId: handoff.reviewRunId,
            findingIndex: handoff.findingIndex,
            label: handoff.label,
            title: handoff.title,
            reviewDatabaseId: first.reviewDatabaseId,
            postRequested: first.postRequestedAt !== null,
          },
        ],
      ];
    }),
  );
}

// 解決の結果を、返信を投稿した(`posted`)行に書く。書いてよい状態(`THREAD_RESOLVE_TRANSITIONS.write.from`)の行だけを書き換える。
// なければ、結果を書く先がないので、例外を投げる。
function writeResolve(
  db: AppDatabase,
  entryId: string,
  changes: PostChanges,
): void {
  const updated = db
    .update(githubPosts)
    .set(changes)
    .where(
      and(
        eq(githubPosts.entryId, entryId),
        eq(githubPosts.state, "posted"),
        or(
          // 出発点の `NO_POST`(試していない)は、状態の列が NULL の行である。
          isNull(githubPosts.resolveState),
          inArray(githubPosts.resolveState, [
            ...recordedStates(THREAD_RESOLVE_TRANSITIONS.write.from),
          ]),
        ),
      ),
    )
    .returning({ id: githubPosts.id })
    .all();
  if (updated.length === 0) {
    throw new Error(`No posted reply to write the resolve of: ${entryId}`);
  }
}

/**
 * SQLite に保存する `ReplyPostStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns GitHub への返信の投稿の記録の保存先。
 */
export function createSqliteReplyPostStore(db: AppDatabase): ReplyPostStore {
  // 1つのトランザクションで、すべての対象の権利を取る。
  const beginAll: ReplyPostStore["beginAll"] = (starts, at) => {
    return db.transaction(
      (tx) => {
        // 1つでも権利を取れなければ、何も書かない。
        // 一覧を読んでから書くまでに、作業項目が消されたら、書かない。レビューの `begin` と同じ確かめである。
        // 違い: リポジトリが登録されているかは、確かめない。返信は、いまのところ、登録を外した後も書く。
        if (starts.some(({ target }) => !itemIsAlive(tx, target.requestId))) {
          return false;
        }
        const rows = starts.map((start) => findPost(tx, start.target));
        if (
          rows.some(
            (existing) =>
              !canBeginReplyPost(
                existing === undefined ? null : toPost(existing),
                at,
              ),
          )
        ) {
          return false;
        }
        starts.forEach(({ target, id }, index) => {
          const existing = rows[index];
          if (existing === undefined) {
            tx.insert(githubPosts)
              .values({
                id,
                changeRequestId: target.requestId,
                entryId: target.entryId,
                state: REPLY_POST_TRANSITIONS.begin.to[0],
                reason: null,
                attempts: attemptsAfterBegin(0),
                commentNodeId: null,
                commentUrl: null,
                updatedAt: at,
              })
              .run();
            return;
          }
          tx.update(githubPosts)
            .set({
              state: REPLY_POST_TRANSITIONS.begin.to[0],
              reason: null,
              attempts: attemptsAfterBegin(existing.attempts),
              updatedAt: at,
            })
            .where(eq(githubPosts.id, existing.id))
            .run();
        });
        return true;
      },
      { behavior: "immediate" },
    );
  };

  return {
    enabledAt(now) {
      return db.transaction(
        (tx) => {
          tx.insert(replyPosting)
            .values({ id: POSTING_ID, enabledAt: now })
            .onConflictDoNothing()
            .run();
          // 行は、いま足したか、前からある。集計は常に値を返すので、行がなければ、足した時刻になる。
          return tx
            .select({ enabledAt: replyPosting.enabledAt })
            .from(replyPosting)
            .where(eq(replyPosting.id, POSTING_ID))
            .all()
            .reduce((_first, row) => row.enabledAt, now);
        },
        { behavior: "immediate" },
      );
    },

    listPostable(sinceMs, onInvalid) {
      const requests = db
        .select({
          requestId: changeRequests.id,
          workItemId: changeRequests.workItemId,
          originRunId: changeRequests.originRunId,
          runId: runs.id,
          result: runs.result,
          repository: runs.repository,
          prNumber: runs.prNumber,
          pushedSha: runs.pushedSha,
        })
        .from(changeRequests)
        .innerJoin(runs, eq(runs.id, changeRequests.runId))
        .innerJoin(workItems, eq(workItems.id, changeRequests.workItemId))
        .where(
          and(
            inArray(runs.result, ENDED),
            gte(runs.finishedAt, new Date(sinceMs)),
            isNotNull(runs.prNumber),
            isNull(workItems.deletedAt),
          ),
        )
        .orderBy(asc(runs.finishedAt), asc(changeRequests.id))
        .all();
      if (requests.length === 0) return [];
      const requestIds = requests.map((request) => request.requestId);
      const entryRows = db
        .select()
        .from(changeRequestEntries)
        .where(inArray(changeRequestEntries.changeRequestId, requestIds))
        .orderBy(
          asc(changeRequestEntries.position),
          asc(changeRequestEntries.id),
        )
        .all();
      const posts = db
        .select()
        .from(githubPosts)
        .where(inArray(githubPosts.changeRequestId, requestIds))
        .all();
      const postRowsOf = Map.groupBy(posts, (row) => row.changeRequestId);
      const origins = findingOrigins(
        db,
        entryRows.filter((row) => row.kind === FINDING_KIND),
      );
      const threads = findingThreads(origins);
      const bodies = bodyOrigins(origins);
      return requests.flatMap((request): PostableRequest[] => {
        const { result, prNumber } = request;
        // 正しくない行は、その行の依頼だけを外す。ほかの依頼の投稿を、止めないため。
        try {
          const postRows = postRowsOf.get(request.requestId) ?? [];
          const postOfEntry = new Map(
            postRows.flatMap((row) =>
              row.entryId === null ? [] : [[row.entryId, toPost(row)] as const],
            ),
          );
          const resolveOfEntry = new Map(
            postRows.flatMap((row) =>
              row.entryId === null
                ? []
                : [[row.entryId, toResolve(row)] as const],
            ),
          );
          const noticeRow = postRows.find((row) => row.entryId === null);
          const entries = entryRows
            .filter((row) => row.changeRequestId === request.requestId)
            .flatMap((row): PostableEntry[] => {
              const { githubDatabaseId } = row;
              // GitHub のコメントの種別と ID を持つ中身だけを返す。画面で打った中身は、候補にならない。
              const kind = GITHUB_KINDS.find(
                (candidate) => candidate === row.kind,
              );
              if (githubDatabaseId === null || kind === undefined) return [];
              return [
                {
                  id: row.id,
                  kind,
                  databaseId: githubDatabaseId,
                  threadNodeId: row.threadNodeId,
                  reply: toReply(row),
                  post: postOfEntry.get(row.id) ?? null,
                },
              ];
            });
          const findings = entryRows
            .filter((row) => row.changeRequestId === request.requestId)
            .flatMap((row): PostableFinding[] => {
              const thread = threads.get(row.id);
              if (thread === undefined) return [];
              return [
                {
                  id: row.id,
                  commentNodeId: thread.commentNodeId,
                  reviewPostRequested: thread.postRequested,
                  reply: toReply(row),
                  post: postOfEntry.get(row.id) ?? null,
                  resolve: resolveOfEntry.get(row.id) ?? null,
                },
              ];
            });
          const bodyFindings = entryRows
            .filter((row) => row.changeRequestId === request.requestId)
            .flatMap((row): PostableBodyFinding[] => {
              const origin = bodies.get(row.id);
              if (origin === undefined) return [];
              if (!isFindingLabel(origin.label)) {
                throw new Error(
                  `Invalid review finding handoff row ${row.id}: label invalid_value`,
                );
              }
              return [
                {
                  id: row.id,
                  reviewRunId: origin.reviewRunId,
                  findingIndex: origin.findingIndex,
                  label: origin.label,
                  title: origin.title,
                  reviewDatabaseId: origin.reviewDatabaseId,
                  reviewPostRequested: origin.postRequested,
                  reply: toReply(row),
                  post: postOfEntry.get(row.id) ?? null,
                },
              ];
            });
          if (
            (entries.length === 0 &&
              findings.length === 0 &&
              bodyFindings.length === 0) ||
            prNumber === null ||
            (result !== "succeeded" &&
              result !== "failed" &&
              result !== "canceled")
          ) {
            return [];
          }
          return [
            {
              requestId: request.requestId,
              workItemId: request.workItemId,
              originRunId: request.originRunId,
              runId: request.runId,
              result,
              repository: request.repository,
              prNumber,
              pushedSha: request.pushedSha,
              entries,
              findings,
              bodyFindings,
              notice: noticeRow === undefined ? null : toPost(noticeRow),
            },
          ];
        } catch {
          onInvalid(request.requestId);
          return [];
        }
      });
    },

    beginAll,

    settle(target, result, id, at) {
      return db.transaction(
        (tx) => {
          const existing = findPost(tx, target);
          if (existing === undefined) {
            tx.insert(githubPosts)
              .values({
                id,
                changeRequestId: target.requestId,
                entryId: target.entryId,
                state: result.state,
                reason: result.reason,
                attempts: 0,
                commentNodeId: null,
                commentUrl: null,
                updatedAt: at,
              })
              .run();
            return true;
          }
          // 書かれていないと言える記録だけを書き換える。結果が分からない失敗は、書かれているかもしれない。
          // `toPost` は、既存の行をすべて読む。壊れた行は、`listPostable` が、その依頼ごと外すので、ここには届かない。
          if (!canSettleReplyPost(toPost(existing))) return false;
          tx.update(githubPosts)
            .set({ state: result.state, reason: result.reason, updatedAt: at })
            .where(eq(githubPosts.id, existing.id))
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },

    complete(target, comment, at) {
      db.transaction(
        (tx) => {
          updatePosting(tx, target, REPLY_POST_TRANSITIONS.complete.from, {
            state: REPLY_POST_TRANSITIONS.complete.to[0],
            reason: null,
            commentNodeId: comment.nodeId,
            commentUrl: comment.url,
            updatedAt: at,
          });
          // 受け取りが、ファクトリー自身の返信を、依頼にしないための行。
          tx.insert(githubComments)
            .values({
              kind: comment.kind,
              githubNodeId: comment.nodeId,
              originRunId: comment.originRunId,
              disposition: FACTORY_POSTED,
              seenAt: at,
            })
            .onConflictDoNothing()
            .run();
        },
        { behavior: "immediate" },
      );
    },

    fail(target, reason, at) {
      db.transaction(
        (tx) => {
          const row = tx
            .select()
            .from(githubPosts)
            .where(
              and(targetOf(target), inStates(REPLY_POST_TRANSITIONS.fail.from)),
            )
            .get();
          if (row === undefined) throw noPostInProgress(target);
          tx.update(githubPosts)
            .set({
              state: REPLY_POST_TRANSITIONS.fail.to[0],
              reason,
              attempts: attemptsAfterPostFailure(row.attempts, reason),
              updatedAt: at,
            })
            .where(eq(githubPosts.id, row.id))
            .run();
        },
        { behavior: "immediate" },
      );
    },

    skipResolve(entryId, reason, at) {
      writeResolve(db, entryId, {
        resolveState: "skipped" satisfies ThreadResolveTarget<"write">,
        resolveReason: reason,
        resolveUpdatedAt: at,
      });
    },

    completeResolve(entryId, reason, at) {
      writeResolve(db, entryId, {
        resolveState: "resolved" satisfies ThreadResolveTarget<"write">,
        resolveReason: reason,
        resolveUpdatedAt: at,
      });
    },

    failResolve(entryId, reason, at) {
      writeResolve(db, entryId, {
        resolveState: "failed" satisfies ThreadResolveTarget<"write">,
        resolveReason: reason,
        // 1つの文で足すので、読んでから書く間に、ほかの書き込みが入らない。
        resolveAttempts: sql`${githubPosts.resolveAttempts} + ${resolveFailureCount(reason)}`,
        resolveUpdatedAt: at,
      });
    },

    abandonStale(beforeMs, at) {
      return db
        .update(githubPosts)
        .set({
          state: REPLY_POST_TRANSITIONS.abandonStale.to[0],
          reason: "unknown_outcome",
          updatedAt: at,
        })
        .where(
          and(
            inStates(REPLY_POST_TRANSITIONS.abandonStale.from),
            lt(githubPosts.updatedAt, new Date(beforeMs)),
          ),
        )
        .returning({ id: githubPosts.id })
        .all().length;
    },

    listByWorkItem(workItemId) {
      return db
        .select({ post: githubPosts, requestId: githubPosts.changeRequestId })
        .from(githubPosts)
        .innerJoin(
          changeRequests,
          eq(changeRequests.id, githubPosts.changeRequestId),
        )
        .where(eq(changeRequests.workItemId, workItemId))
        .all()
        .map((row): RecordedPost => ({
          requestId: row.requestId,
          entryId: row.post.entryId,
          post: toPost(row.post),
          resolve: toResolve(row.post),
        }));
    },

    listHeld() {
      const held: ReplyPostState = "held";
      return db
        .selectDistinct({ runId: runs.id, workItemId: runs.workItemId })
        .from(githubPosts)
        .innerJoin(
          changeRequests,
          eq(changeRequests.id, githubPosts.changeRequestId),
        )
        .innerJoin(runs, eq(runs.id, changeRequests.runId))
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(
          and(
            eq(githubPosts.state, held),
            isNotNull(githubPosts.entryId),
            eq(workItems.status, "in_review"),
            isNull(workItems.deletedAt),
            isLatestRunOfItem(db),
          ),
        )
        .orderBy(asc(runs.id))
        .all()
        .map((row): HeldRequest => row);
    },
  };
}
