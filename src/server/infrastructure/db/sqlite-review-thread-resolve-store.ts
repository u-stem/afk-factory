import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";

import type {
  ReviewThreadResolveStore,
  ReviewThreadResolveTarget,
  ThreadResolveKey,
} from "@/server/application/ports/review-thread-resolve-store";
import {
  isThreadResolveReason,
  isThreadResolveState,
  type ThreadResolve,
} from "@/server/domain/github-reply";
import { resolveFailureCount } from "@/server/domain/post-attempt";
import {
  canWriteThreadResolve,
  recordedStates,
  THREAD_RESOLVE_TRANSITIONS,
  type ThreadResolveTarget,
} from "@/server/domain/post-transition";
import { settledPreviousFindings } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubComments,
  githubPullRequests,
  pullRequestReviewComments,
  pullRequestReviewPosts,
  pullRequestReviewReplies,
  pullRequestReviews,
  pullRequestReviewThreadResolves,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { registeredRepository } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 値は domain が決める(`ReviewPostState`、`ThreadResolveState`)。
const POSTED = "posted";
const FAILED = "failed";
// 返信の記録の扱い。値は domain が決める。
const IGNORED = "ignored";
// 数えなかった理由のうち、数えてよい返信を、上限のために渡さなかったもの(`ReplyIgnoreReason`)。
const OVER_LIMIT = "over_limit";

type ResolveRow = typeof pullRequestReviewThreadResolves.$inferSelect;

// 状態と理由は DB では検査しない文字列なので、読み戻すときに確かめる。
function toResolve(row: ResolveRow): ThreadResolve {
  if (
    !isThreadResolveState(row.state) ||
    (row.reason !== null && !isThreadResolveReason(row.reason))
  ) {
    throw new Error(
      `Invalid pull request review thread resolve row ${row.reviewId}/${row.findingIndex}: invalid_value`,
    );
  }
  return {
    state: row.state,
    reason: row.reason,
    attempts: row.attempts,
    updatedAt: row.updatedAt,
  };
}

/**
 * SQLite に保存する `ReviewThreadResolveStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 前の指摘のスレッドを解決した結果の記録の保存先。
 */
export function createSqliteReviewThreadResolveStore(
  db: AppDatabase,
): ReviewThreadResolveStore {
  // 結果を書く。行がなければ足し、解決できなかった(`failed`)行だけを書き換える。解決済みと解決しなかった行は、書き換えない。
  function write(
    key: ThreadResolveKey,
    result: {
      // 書ける状態は、動きの表(`THREAD_RESOLVE_TRANSITIONS.write`)が決める。
      readonly state: ThreadResolveTarget<"write">;
      readonly reason: string | null;
      /** 試した回数に足す数。 */
      readonly attempt: 0 | 1;
      readonly at: Date;
    },
  ): void {
    db.insert(pullRequestReviewThreadResolves)
      .values({
        reviewId: key.reviewId,
        findingIndex: key.findingIndex,
        previousReviewId: key.previousReviewId,
        state: result.state,
        reason: result.reason,
        attempts: result.attempt,
        updatedAt: result.at,
      })
      .onConflictDoUpdate({
        target: [
          pullRequestReviewThreadResolves.reviewId,
          pullRequestReviewThreadResolves.findingIndex,
        ],
        set: {
          state: result.state,
          reason: result.reason,
          attempts: sql`${pullRequestReviewThreadResolves.attempts} + ${result.attempt}`,
          updatedAt: result.at,
        },
        setWhere: inArray(pullRequestReviewThreadResolves.state, [
          ...recordedStates(THREAD_RESOLVE_TRANSITIONS.write.from),
        ]),
      })
      .run();
  }

  return {
    listTargets(sinceMs, onInvalid) {
      const rows = db
        .select({
          reviewId: pullRequestReviews.id,
          pullRequestId: githubPullRequests.githubNodeId,
          repository: githubPullRequests.repositoryFullName,
          number: githubPullRequests.number,
          requestedAt: pullRequestReviews.postRequestedAt,
          reviewReport: runs.reviewReport,
          sentAt: pullRequestReviewPosts.updatedAt,
        })
        .from(pullRequestReviews)
        .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .innerJoin(
          githubPullRequests,
          eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
        )
        .innerJoin(
          pullRequestReviewPosts,
          eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
        )
        .where(
          and(
            eq(pullRequestReviewPosts.state, POSTED),
            gte(pullRequestReviewPosts.updatedAt, new Date(sinceMs)),
            eq(runs.result, "succeeded"),
            isNotNull(runs.reviewReport),
            isNull(workItems.deletedAt),
            registeredRepository(db),
          ),
        )
        .orderBy(
          asc(pullRequestReviewPosts.updatedAt),
          asc(pullRequestReviews.id),
        )
        .all();
      return rows.flatMap((row): ReviewThreadResolveTarget[] => {
        const stored = parseStoredReviewReport(row.reviewReport);
        if (stored.kind !== "report") return [];
        const settled = settledPreviousFindings(stored.report);
        if (settled === null) return [];
        // 正しくない行は、その再レビューだけを外す。ほかの再レビューの解決を、止めないため。
        try {
          const resolves = new Map(
            db
              .select()
              .from(pullRequestReviewThreadResolves)
              .where(eq(pullRequestReviewThreadResolves.reviewId, row.reviewId))
              .all()
              .map((resolve) => [resolve.findingIndex, toResolve(resolve)]),
          );
          return settled.indexes.flatMap(
            (findingIndex): ReviewThreadResolveTarget[] => {
              const resolve = resolves.get(findingIndex) ?? null;
              if (!canWriteThreadResolve(resolve)) return [];
              const comment = db
                .select({ nodeId: pullRequestReviewComments.githubNodeId })
                .from(pullRequestReviewComments)
                .innerJoin(
                  pullRequestReviewPosts,
                  eq(
                    pullRequestReviewPosts.id,
                    pullRequestReviewComments.postId,
                  ),
                )
                .where(
                  and(
                    eq(pullRequestReviewPosts.reviewId, settled.reviewId),
                    eq(pullRequestReviewComments.findingIndex, findingIndex),
                  ),
                )
                .get();
              if (comment === undefined) return [];
              return [
                {
                  reviewId: row.reviewId,
                  findingIndex,
                  previousReviewId: settled.reviewId,
                  commentNodeId: comment.nodeId,
                  pullRequestId: row.pullRequestId,
                  repository: row.repository,
                  number: row.number,
                  sentAt: row.sentAt,
                  requested: row.requestedAt !== null,
                  resolve,
                },
              ];
            },
          );
        } catch {
          onInvalid(row.reviewId);
          return [];
        }
      });
    },

    listByWorkItem(workItemId) {
      const resolves = new Map<string, ThreadResolve[]>();
      const rows = db
        .select({
          runId: runs.id,
          resolve: pullRequestReviewThreadResolves,
        })
        .from(pullRequestReviewThreadResolves)
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.id, pullRequestReviewThreadResolves.reviewId),
        )
        .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
        .where(eq(runs.workItemId, workItemId))
        .orderBy(
          asc(pullRequestReviewThreadResolves.reviewId),
          asc(pullRequestReviewThreadResolves.findingIndex),
        )
        .all();
      for (const row of rows) {
        const known = resolves.get(row.runId);
        const resolve = toResolve(row.resolve);
        if (known === undefined) resolves.set(row.runId, [resolve]);
        else known.push(resolve);
      }
      return resolves;
    },

    skipResolve(key, reason, at) {
      write(key, { state: "skipped", reason, attempt: 0, at });
    },

    completeResolve(key, reason, at) {
      write(key, { state: "resolved", reason, attempt: 0, at });
    },

    failResolve(key, reason, at) {
      write(key, {
        state: FAILED,
        reason,
        attempt: resolveFailureCount(reason),
        at,
      });
    },

    findUnreadReplies(reviewId, replyIds) {
      if (replyIds.length === 0) return new Set();
      const own = new Set([
        ...db
          .select({ id: githubComments.githubNodeId })
          .from(githubComments)
          .where(
            and(
              eq(githubComments.kind, "review_comment"),
              eq(githubComments.disposition, "factory_posted"),
              inArray(githubComments.githubNodeId, [...replyIds]),
            ),
          )
          .all()
          .map(({ id }) => id),
        ...db
          .select({ id: pullRequestReviewComments.githubNodeId })
          .from(pullRequestReviewComments)
          .where(inArray(pullRequestReviewComments.githubNodeId, [...replyIds]))
          .all()
          .map(({ id }) => id),
      ]);
      const judged = db
        .select({ createdAt: pullRequestReviews.createdAt })
        .from(pullRequestReviews)
        .where(eq(pullRequestReviews.id, reviewId))
        .get();
      const read = new Set(
        db
          .select({
            id: pullRequestReviewReplies.githubNodeId,
            disposition: pullRequestReviewReplies.disposition,
            reason: pullRequestReviewReplies.reason,
            tiedAt: pullRequestReviews.createdAt,
          })
          .from(pullRequestReviewReplies)
          .leftJoin(
            pullRequestReviews,
            eq(pullRequestReviews.id, pullRequestReviewReplies.reviewId),
          )
          .where(inArray(pullRequestReviewReplies.githubNodeId, [...replyIds]))
          .all()
          .filter(
            (row) =>
              (row.disposition === IGNORED && row.reason !== OVER_LIMIT) ||
              (row.tiedAt !== null &&
                judged !== undefined &&
                row.tiedAt.getTime() <= judged.createdAt.getTime()),
          )
          .map(({ id }) => id),
      );
      return new Set(replyIds.filter((id) => !own.has(id) && !read.has(id)));
    },
  };
}
