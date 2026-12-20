import { and, asc, eq, gt, gte, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import type {
  SupersededReview,
  SupersededReviewStore,
} from "@/server/application/ports/superseded-review-store";
import {
  isReviewHideState,
  type ReviewHide,
} from "@/server/domain/review-hide";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  githubPullRequests,
  pullRequestReviewPosts,
  pullRequestReviews,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { registeredRepository } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";

// 値は domain が決める(`ReviewPostState`)。
const POSTED = "posted";

// 隠した結果の3つの列を、記録にする。状態は DB では検査しないので、読み戻すときに確かめる。
function toHide(row: {
  readonly postId: string;
  readonly state: string | null;
  readonly attempts: number;
  readonly updatedAt: Date | null;
}): ReviewHide | null {
  if (row.state === null) return null;
  if (!isReviewHideState(row.state) || row.updatedAt === null) {
    throw new Error(
      `Invalid pull request review post row ${row.postId}: invalid_hide`,
    );
  }
  return {
    state: row.state,
    attempts: row.attempts,
    updatedAt: row.updatedAt,
  };
}

/**
 * SQLite に保存する `SupersededReviewStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 */
export function createSqliteSupersededReviewStore(
  db: AppDatabase,
): SupersededReviewStore {
  const newer = alias(pullRequestReviews, "newer_reviews");
  const newerPosts = alias(pullRequestReviewPosts, "newer_posts");
  // 隠してよい記録か。まだ試していないか、隠せなかったもの。
  const open = or(
    isNull(pullRequestReviewPosts.hideState),
    eq(pullRequestReviewPosts.hideState, "failed"),
  );
  return {
    listSuperseded(sinceMs) {
      return db
        .select({
          postId: pullRequestReviewPosts.id,
          reviewNodeId: sql<string>`${pullRequestReviewPosts.githubNodeId}`,
          repository: githubPullRequests.repositoryFullName,
          number: githubPullRequests.number,
          requested: sql<number>`max(${newer.postRequestedAt} is not null)`,
          state: pullRequestReviewPosts.hideState,
          attempts: pullRequestReviewPosts.hideAttempts,
          updatedAt: pullRequestReviewPosts.hideUpdatedAt,
        })
        .from(pullRequestReviewPosts)
        .innerJoin(
          pullRequestReviews,
          eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
        )
        .innerJoin(
          githubPullRequests,
          eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
        )
        .innerJoin(
          newer,
          and(
            eq(newer.githubNodeId, pullRequestReviews.githubNodeId),
            gt(newer.createdAt, pullRequestReviews.createdAt),
          ),
        )
        .innerJoin(newerPosts, eq(newerPosts.reviewId, newer.id))
        .innerJoin(runs, eq(runs.id, newer.runId))
        .innerJoin(workItems, eq(workItems.id, runs.workItemId))
        .where(
          and(
            eq(pullRequestReviewPosts.state, POSTED),
            isNotNull(pullRequestReviewPosts.githubNodeId),
            open,
            eq(newerPosts.state, POSTED),
            gte(newerPosts.updatedAt, new Date(sinceMs)),
            isNull(workItems.deletedAt),
            registeredRepository(db),
          ),
        )
        .groupBy(pullRequestReviewPosts.id)
        .orderBy(
          asc(pullRequestReviews.createdAt),
          asc(pullRequestReviewPosts.id),
        )
        .all()
        .map(
          ({
            state,
            attempts,
            updatedAt,
            requested,
            ...row
          }): SupersededReview => ({
            ...row,
            requested: requested === 1,
            hide: toHide({ postId: row.postId, state, attempts, updatedAt }),
          }),
        );
    },

    recordHide(postId, state, at) {
      db.update(pullRequestReviewPosts)
        .set({
          hideState: state,
          hideAttempts: sql`${pullRequestReviewPosts.hideAttempts} + ${state === "failed" ? 1 : 0}`,
          hideUpdatedAt: at,
        })
        .where(and(eq(pullRequestReviewPosts.id, postId), open))
        .run();
    },
  };
}
