import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";

import type {
  ReplyTarget,
  ReviewReplyStore,
} from "@/server/application/ports/review-reply-store";
import {
  isReviewTrigger,
  replyStreak,
  type ReviewTrigger,
} from "@/server/domain/pull-request-review";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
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
import { recordStatusChange } from "@/server/infrastructure/db/sqlite-work-item-repository";

// 値は domain が決める(`IssueDisposition`、`ReviewPostState`、`ReviewTrigger`、`StatusChangeReason`)。
const ADDED = "added";
const POSTED = "posted";
const RESOLVED = "resolved";
const COUNTED = "counted";
const IGNORED = "ignored";
const FACTORY_POSTED = "factory_posted";
const REVIEW_COMMENT = "review_comment";
const REPLY_TRIGGER: ReviewTrigger = "reply";
const REREVIEW: StatusChangeReason = "rereview";

// 1回の問い合わせに渡す ID の数。SQLite の変数の上限に、余裕を持って収める。
const FIND_CHUNK = 500;

// ファクトリーが解決したスレッド(理由がない解決)の行と、スレッドの最初のコメントの ID。解決済みだったスレッドと、消えたスレッドは、人が解決したものとして、含めない。
// `pullRequestId` を渡すと、その PR のものだけを返す。
function factoryResolvedRows(
  db: AppDatabase,
  pullRequestId: string | undefined,
) {
  return db
    .select({
      reviewId: pullRequestReviewThreadResolves.reviewId,
      findingIndex: pullRequestReviewThreadResolves.findingIndex,
      nodeId: pullRequestReviewComments.githubNodeId,
    })
    .from(pullRequestReviewThreadResolves)
    .innerJoin(
      pullRequestReviews,
      eq(pullRequestReviews.id, pullRequestReviewThreadResolves.reviewId),
    )
    .innerJoin(
      pullRequestReviewPosts,
      eq(
        pullRequestReviewPosts.reviewId,
        pullRequestReviewThreadResolves.previousReviewId,
      ),
    )
    .innerJoin(
      pullRequestReviewComments,
      and(
        eq(pullRequestReviewComments.postId, pullRequestReviewPosts.id),
        eq(
          pullRequestReviewComments.findingIndex,
          pullRequestReviewThreadResolves.findingIndex,
        ),
      ),
    )
    .where(
      and(
        pullRequestId === undefined
          ? undefined
          : eq(pullRequestReviews.githubNodeId, pullRequestId),
        eq(pullRequestReviewThreadResolves.state, RESOLVED),
        isNull(pullRequestReviewThreadResolves.reason),
      ),
    )
    .all();
}

/**
 * SQLite に保存する `ReviewReplyStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns ファクトリーの指摘への返信の記録の保存先。
 */
export function createSqliteReviewReplyStore(
  db: AppDatabase,
): ReviewReplyStore {
  return {
    listTargets() {
      const items = db
        .select({
          pullRequestId: githubPullRequests.githubNodeId,
          repository: githubPullRequests.repositoryFullName,
          number: githubPullRequests.number,
          workItemId: workItems.id,
        })
        .from(githubPullRequests)
        .innerJoin(workItems, eq(workItems.id, githubPullRequests.workItemId))
        .where(
          and(
            eq(githubPullRequests.disposition, ADDED),
            isNull(workItems.deletedAt),
            eq(workItems.status, "reported"),
            registeredRepository(db),
          ),
        )
        .orderBy(asc(workItems.position))
        .all();
      const targets: ReplyTarget[] = [];
      for (const item of items) {
        // この PR の、すべてのレビューを新しい順に。きっかけの連なりは、タスクをまたいで数える。
        const reviews = db
          .select({
            id: pullRequestReviews.id,
            trigger: pullRequestReviews.trigger,
            createdAt: pullRequestReviews.createdAt,
            workItemId: runs.workItemId,
          })
          .from(pullRequestReviews)
          .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
          .where(eq(pullRequestReviews.githubNodeId, item.pullRequestId))
          .orderBy(
            desc(pullRequestReviews.createdAt),
            desc(pullRequestReviews.id),
          )
          .all();
        const triggers = reviews.map((review) => {
          if (!isReviewTrigger(review.trigger)) {
            throw new Error(
              `Invalid pull request review row ${review.id}: trigger invalid_value`,
            );
          }
          return review.trigger;
        });
        const latest = reviews.find(
          (review) => review.workItemId === item.workItemId,
        );
        if (latest === undefined) continue;
        const post = db
          .select({
            id: pullRequestReviewPosts.id,
            state: pullRequestReviewPosts.state,
          })
          .from(pullRequestReviewPosts)
          .where(eq(pullRequestReviewPosts.reviewId, latest.id))
          .get();
        if (post?.state !== POSTED) continue;
        // どの投稿の指摘のスレッドへの返信も、数える。指摘が古いレビューのものでも、見ていない返信は、見落とさない。
        const rootIds = new Set(
          db
            .select({ id: pullRequestReviewComments.githubNodeId })
            .from(pullRequestReviewComments)
            .innerJoin(
              pullRequestReviewPosts,
              eq(pullRequestReviewPosts.id, pullRequestReviewComments.postId),
            )
            .innerJoin(
              pullRequestReviews,
              eq(pullRequestReviews.id, pullRequestReviewPosts.reviewId),
            )
            .where(eq(pullRequestReviews.githubNodeId, item.pullRequestId))
            .all()
            .map(({ id }) => id),
        );
        targets.push({
          ...item,
          reviewId: latest.id,
          rootIds,
          factoryResolved: new Set(
            factoryResolvedRows(db, item.pullRequestId).map(
              ({ nodeId }) => nodeId,
            ),
          ),
          streak: replyStreak(triggers),
        });
      }
      return targets;
    },

    forgetFactoryResolved(rootIds) {
      const forgotten = new Set(rootIds);
      for (const row of factoryResolvedRows(db, undefined)) {
        if (!forgotten.has(row.nodeId)) continue;
        db.update(pullRequestReviewThreadResolves)
          .set({ reason: "already_resolved" })
          .where(
            and(
              eq(pullRequestReviewThreadResolves.reviewId, row.reviewId),
              eq(
                pullRequestReviewThreadResolves.findingIndex,
                row.findingIndex,
              ),
            ),
          )
          .run();
      }
    },

    findFactoryPosted(ids) {
      const posted = new Set<string>();
      for (let start = 0; start < ids.length; start += FIND_CHUNK) {
        const rows = db
          .select({ id: githubComments.githubNodeId })
          .from(githubComments)
          .where(
            and(
              eq(githubComments.kind, REVIEW_COMMENT),
              eq(githubComments.disposition, FACTORY_POSTED),
              inArray(
                githubComments.githubNodeId,
                ids.slice(start, start + FIND_CHUNK),
              ),
            ),
          )
          .all();
        for (const { id } of rows) posted.add(id);
      }
      return posted;
    },

    findSeen(ids) {
      const seen = new Set<string>();
      for (let start = 0; start < ids.length; start += FIND_CHUNK) {
        const rows = db
          .select({ id: pullRequestReviewReplies.githubNodeId })
          .from(pullRequestReviewReplies)
          .where(
            inArray(
              pullRequestReviewReplies.githubNodeId,
              ids.slice(start, start + FIND_CHUNK),
            ),
          )
          .all();
        for (const { id } of rows) seen.add(id);
      }
      return seen;
    },

    record({ pullRequestId, workItemId, decisions, start, at }) {
      // タスクを移すのと、返信を書くのは、1つのトランザクションにする。IMMEDIATE で始める理由は、`move` と同じ。
      // 移せなければ、何も書かない。書くと、数えた返信が、次の実行に結ばれてしまう。
      return db.transaction(
        (tx) => {
          if (start) {
            const moved = tx
              .update(workItems)
              .set({ status: "todo", finishedAt: null })
              .where(
                and(
                  eq(workItems.id, workItemId),
                  eq(workItems.status, "reported"),
                  isNull(workItems.deletedAt),
                ),
              )
              .returning({ id: workItems.id })
              .all();
            if (moved.length === 0) return "item_moved";
            recordStatusChange(tx, workItemId, "reported", "todo", {
              at,
              actor: "factory",
              reason: REREVIEW,
              runId: null,
            });
            tx.update(githubPullRequests)
              .set({ rereviewTrigger: REPLY_TRIGGER })
              .where(eq(githubPullRequests.githubNodeId, pullRequestId))
              .run();
          }
          for (const decision of decisions) {
            const { outcome } = decision;
            tx.insert(pullRequestReviewReplies)
              .values({
                githubNodeId: decision.id,
                pullRequestId,
                reviewCommentId: decision.reviewCommentId,
                disposition: outcome.kind === "counted" ? COUNTED : IGNORED,
                reason: outcome.kind === "ignored" ? outcome.reason : null,
                reviewId: null,
                authorLogin:
                  outcome.kind === "counted" ? decision.authorLogin : null,
                authorIsViewer: decision.authorIsViewer,
                body: outcome.kind === "counted" ? outcome.body : null,
                path: outcome.kind === "counted" ? outcome.path : null,
                line: outcome.kind === "counted" ? outcome.line : null,
                createdAt: decision.createdAt,
                seenAt: at,
              })
              .onConflictDoNothing()
              .run();
          }
          return start ? "started" : "recorded";
        },
        { behavior: "immediate" },
      );
    },
  };
}
