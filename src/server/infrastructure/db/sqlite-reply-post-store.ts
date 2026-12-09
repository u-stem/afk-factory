import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
  sql,
} from "drizzle-orm";

import type {
  HeldRequest,
  PostableEntry,
  PostableRequest,
  PostTarget,
  RecordedPost,
  ReplyPostStore,
} from "@/server/application/ports/reply-post-store";
import { isChangeRequestReplyKind } from "@/server/domain/change-request";
import {
  type GithubCommentDisposition,
  type GithubCommentKind,
} from "@/server/domain/github-comment";
import {
  canRetryPost,
  isNotWrittenReason,
  isReplyPostReason,
  isReplyPostState,
  type ReplyPost,
  type ReplyPostState,
} from "@/server/domain/github-reply";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubComments,
  githubPosts,
  replyPosting,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { isLatestRunOfItem } from "@/server/infrastructure/db/sqlite-run-repository";

// GitHub のコメントから受け取った中身の種別。画面と CLI で打った中身(`screen`)を、投稿の候補にしないための絞り込みである。
const GITHUB_KINDS: readonly GithubCommentKind[] = [
  "review_comment",
  "review",
  "issue_comment",
];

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

// 結果を書く行を、`posting` の行に限って更新する。なければ、結果を書く先がないので、例外を投げる。
function updatePosting(
  tx: Transaction,
  target: PostTarget,
  changes: PostChanges,
): void {
  const updated = tx
    .update(githubPosts)
    .set(changes)
    .where(and(targetOf(target), eq(githubPosts.state, "posting")))
    .returning({ id: githubPosts.id })
    .all();
  if (updated.length === 0) {
    throw new Error(
      `No post in progress for the change request ${target.requestId}`,
    );
  }
}

/**
 * SQLite に保存する `ReplyPostStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns GitHub への返信の投稿の記録の保存先。
 */
export function createSqliteReplyPostStore(db: AppDatabase): ReplyPostStore {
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
      const entryRowsOf = Map.groupBy(entryRows, (row) => row.changeRequestId);
      const postRowsOf = Map.groupBy(posts, (row) => row.changeRequestId);
      return requests.flatMap((request): PostableRequest[] => {
        const { result, prNumber } = request;
        if (
          prNumber === null ||
          (result !== "succeeded" &&
            result !== "failed" &&
            result !== "canceled")
        ) {
          return [];
        }
        // 正しくない行は、その行の依頼だけを外す。ほかの依頼の投稿を、止めないため。
        try {
          const postRows = postRowsOf.get(request.requestId) ?? [];
          const postOfEntry = new Map(
            postRows.flatMap((row) =>
              row.entryId === null ? [] : [[row.entryId, toPost(row)] as const],
            ),
          );
          const noticeRow = postRows.find((row) => row.entryId === null);
          const entries = (entryRowsOf.get(request.requestId) ?? []).flatMap(
            (row): PostableEntry[] => {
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
            },
          );
          if (entries.length === 0) return [];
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
              notice: noticeRow === undefined ? null : toPost(noticeRow),
            },
          ];
        } catch {
          onInvalid(request.requestId);
          return [];
        }
      });
    },

    screenBodies(originRunId) {
      return db
        .select({ body: changeRequestEntries.body })
        .from(changeRequestEntries)
        .innerJoin(
          changeRequests,
          eq(changeRequests.id, changeRequestEntries.changeRequestId),
        )
        .where(
          and(
            eq(changeRequests.originRunId, originRunId),
            eq(changeRequestEntries.kind, "screen"),
          ),
        )
        .all()
        .map((row) => row.body);
    },

    begin(target, id, at) {
      return db.transaction(
        (tx) => {
          const existing = findPost(tx, target);
          if (existing === undefined) {
            tx.insert(githubPosts)
              .values({
                id,
                changeRequestId: target.requestId,
                entryId: target.entryId,
                state: "posting",
                reason: null,
                attempts: 1,
                commentNodeId: null,
                commentUrl: null,
                updatedAt: at,
              })
              .run();
            return true;
          }
          if (!canRetryPost(toPost(existing), at)) return false;
          tx.update(githubPosts)
            .set({
              state: "posting",
              reason: null,
              attempts: existing.attempts + 1,
              updatedAt: at,
            })
            .where(eq(githubPosts.id, existing.id))
            .run();
          return true;
        },
        { behavior: "immediate" },
      );
    },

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
          const retryable =
            existing.state === "failed" &&
            isNotWrittenReason(toPost(existing).reason);
          if (!retryable) return false;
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
          updatePosting(tx, target, {
            state: comment.state,
            reason: comment.reason,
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
          updatePosting(tx, target, {
            state: "failed",
            reason,
            // 回数の上限に当たったときは、書かれていないので、試す回数に数えない。
            ...(reason === "rate_limited"
              ? { attempts: sql`max(${githubPosts.attempts} - 1, 0)` }
              : {}),
            updatedAt: at,
          });
        },
        { behavior: "immediate" },
      );
    },

    abandonStale(beforeMs, at) {
      return db
        .update(githubPosts)
        .set({ state: "failed", reason: "unknown_outcome", updatedAt: at })
        .where(
          and(
            eq(githubPosts.state, "posting"),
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
