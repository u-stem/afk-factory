import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  or,
} from "drizzle-orm";

import type {
  HandoffCandidate,
  HandoffRecord,
  HandOffResult,
  ReviewHandoffStore,
} from "@/server/application/ports/review-handoff-store";
import {
  findingFixRounds,
  isReviewTrigger,
  type ReviewTrigger,
} from "@/server/domain/pull-request-review";
import {
  type HandoffRefusal,
  isHandoffOutcome,
} from "@/server/domain/review-handoff";
import { isReviewPostState } from "@/server/domain/review-post";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  pullRequestReviewPosts,
  pullRequestReviews,
  reviewHandoffs,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import {
  appendEntries,
  insertRequest,
} from "@/server/infrastructure/db/sqlite-change-request-repository";
import {
  isTrustedChain,
  notFromViewer,
} from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { isLatestRunOfItem } from "@/server/infrastructure/db/sqlite-run-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 指摘を渡す判断に進めるレビューの項目の状態。完了と中止は、渡さない理由(`review_closed`)を書くために含める。
const CANDIDATE_STATUSES = ["reported", "done", "canceled"] as const;

const HANDED_OFF = "handed_off";

// 同じ PR のレビューを、新しい順に並べたもの。各行は、指摘を渡したかを持つ。
type PullRequestReview = {
  readonly id: string;
  readonly runId: string;
  readonly mode: string;
  readonly trigger: ReviewTrigger;
  readonly handedOff: boolean;
};

function reviewsOf(
  source: Pick<AppDatabase, "select">,
  pullRequestId: string,
): PullRequestReview[] {
  return source
    .select({
      id: pullRequestReviews.id,
      runId: pullRequestReviews.runId,
      mode: pullRequestReviews.mode,
      trigger: pullRequestReviews.trigger,
      outcome: reviewHandoffs.outcome,
    })
    .from(pullRequestReviews)
    .leftJoin(
      reviewHandoffs,
      eq(reviewHandoffs.runId, pullRequestReviews.runId),
    )
    .where(eq(pullRequestReviews.githubNodeId, pullRequestId))
    .orderBy(desc(pullRequestReviews.createdAt), desc(pullRequestReviews.id))
    .all()
    .map((row) => {
      // きっかけは DB では検査しない文字列なので、読み戻すときに確かめる。
      if (!isReviewTrigger(row.trigger)) {
        throw new Error(
          `Invalid pull request review row ${row.id}: trigger invalid_value`,
        );
      }
      return {
        id: row.id,
        runId: row.runId,
        mode: row.mode,
        trigger: row.trigger,
        handedOff: row.outcome === HANDED_OFF,
      };
    });
}

// この実行のレビューから先(前のレビュー)へ、新しい順に並べたもの。先頭がこの実行。この実行の記録がなければ空(記録のない実行は、候補にならない)。
// 連なりを信頼できるかと、渡した回数は、この実行を除いた前のレビューから決める。この実行は、まだ判断していない。
function chainFrom(
  reviews: readonly PullRequestReview[],
  runId: string,
): PullRequestReview[] {
  const own = reviews.findIndex((review) => review.runId === runId);
  return own === -1 ? [] : reviews.slice(own);
}

// ファクトリーが PR に最後に push したコミット。PR を作った実行と、その PR への修正の実行のうち、push した実行の最後のもの(`lastPushedSha` と同じ決まり)。
function lastPushedSha(
  source: Pick<AppDatabase, "select">,
  originRunId: string,
): string | null {
  const row = source
    .select({ pushedSha: runs.pushedSha })
    .from(runs)
    .where(
      and(
        or(eq(runs.id, originRunId), eq(runs.originRunId, originRunId)),
        isNotNull(runs.pushedSha),
      ),
    )
    .orderBy(desc(runs.startedAt), desc(runs.attempt))
    .get();
  return row?.pushedSha ?? null;
}

// 判断は DB では検査しない文字列なので、読み戻すときに確かめる。
function toRecord(row: typeof reviewHandoffs.$inferSelect): HandoffRecord {
  if (!isHandoffOutcome(row.outcome)) {
    throw new Error(
      `Invalid review handoff row ${row.runId}: outcome invalid_value`,
    );
  }
  return {
    outcome: row.outcome,
    findingCount: row.findingCount,
    decidedAt: row.decidedAt,
  };
}

/**
 * SQLite に保存する `ReviewHandoffStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns レビューの指摘を渡す判断と書き込みの保存先。
 */
export function createSqliteReviewHandoffStore(
  db: AppDatabase,
): ReviewHandoffStore {
  // 判断していない実行を読む。`only` があれば、その実行だけ。
  function readUndecided(only?: string): HandoffCandidate[] {
    const rows = db
      .select({
        runId: runs.id,
        reviewItemId: workItems.id,
        pullRequestId: githubPullRequests.githubNodeId,
        repository: githubPullRequests.repositoryFullName,
        repositoryId: githubPullRequests.repositoryGithubId,
        number: githubPullRequests.number,
        url: githubPullRequests.url,
        reviewReport: runs.reviewReport,
        postState: pullRequestReviewPosts.state,
      })
      .from(runs)
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .innerJoin(pullRequestReviews, eq(pullRequestReviews.runId, runs.id))
      .innerJoin(
        githubPullRequests,
        eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
      )
      .leftJoin(
        pullRequestReviewPosts,
        eq(pullRequestReviewPosts.reviewId, pullRequestReviews.id),
      )
      .leftJoin(reviewHandoffs, eq(reviewHandoffs.runId, runs.id))
      .where(
        and(
          eq(runs.result, "succeeded"),
          isNotNull(runs.reviewReport),
          isNotNull(runs.finishedAt),
          isNull(workItems.deletedAt),
          inArray(workItems.status, [...CANDIDATE_STATUSES]),
          isLatestRunOfItem(db),
          isNull(reviewHandoffs.runId),
          only === undefined ? undefined : eq(runs.id, only),
        ),
      )
      .orderBy(asc(runs.finishedAt), asc(runs.id))
      .all();
    return rows.map((row): HandoffCandidate => {
      if (row.postState !== null && !isReviewPostState(row.postState)) {
        throw new Error(
          `Invalid pull request review post row of run ${row.runId}: state invalid_value`,
        );
      }
      const stored = parseStoredReviewReport(row.reviewReport);
      const report = stored.kind === "report" ? stored.report : null;
      const chain = chainFrom(reviewsOf(db, row.pullRequestId), row.runId);
      return {
        runId: row.runId,
        reviewItemId: row.reviewItemId,
        pullRequest: {
          id: row.pullRequestId,
          repository: row.repository,
          repositoryId: row.repositoryId,
          number: row.number,
          url: row.url,
        },
        report,
        findingCount: report?.findings.length ?? 0,
        trusted: isTrustedChain(chain, notFromViewer(db, row.pullRequestId)),
        post: row.postState,
        rounds: findingFixRounds(chain.slice(1)),
      };
    });
  }

  return {
    listUndecided: () => readUndecided(),

    findUndecided: (runId) => readUndecided(runId)[0],

    refuse(runId, reason, findingCount, at) {
      return (
        db
          .insert(reviewHandoffs)
          .values({ runId, outcome: reason, findingCount, decidedAt: at })
          .onConflictDoNothing()
          .returning({ runId: reviewHandoffs.runId })
          .all().length > 0
      );
    },

    handOff(input) {
      // 確かめと書き込みを、1つのトランザクションにする。待つ間に、元の項目や依頼が動いたかもしれない。
      return db.transaction(
        (tx): HandOffResult => {
          const decided = tx
            .select({ runId: reviewHandoffs.runId })
            .from(reviewHandoffs)
            .where(eq(reviewHandoffs.runId, input.runId))
            .get();
          if (decided !== undefined) return { kind: "already" };
          const refuse = (reason: HandoffRefusal): HandOffResult => {
            tx.insert(reviewHandoffs)
              .values({
                runId: input.runId,
                outcome: reason,
                findingCount: input.entries.length,
                decidedAt: input.at,
              })
              .run();
            return { kind: "refused", reason };
          };
          const origin = tx
            .select({ id: workItems.id })
            .from(workItems)
            .where(
              and(
                eq(workItems.id, input.workItemId),
                eq(workItems.status, "in_review"),
                isNull(workItems.deletedAt),
              ),
            )
            .get();
          if (origin === undefined) return refuse("origin_not_in_review");
          const queued = tx
            .select({
              id: changeRequests.id,
              originRunId: changeRequests.originRunId,
            })
            .from(changeRequests)
            .where(
              and(
                eq(changeRequests.workItemId, input.workItemId),
                isNull(changeRequests.runId),
                isNull(changeRequests.withdrawnAt),
              ),
            )
            .get();
          if (
            queued !== undefined &&
            queued.originRunId !== input.originRunId
          ) {
            return refuse("not_current_pull_request");
          }
          if (lastPushedSha(tx, input.originRunId) !== input.reviewedHeadSha) {
            return refuse("head_moved");
          }
          const rounds = findingFixRounds(
            chainFrom(reviewsOf(tx, input.pullRequestId), input.runId).slice(1),
          );
          if (rounds >= input.roundLimit) return refuse("limit_reached");
          const existing =
            queued === undefined
              ? 0
              : tx
                  .select({ total: count() })
                  .from(changeRequestEntries)
                  .where(eq(changeRequestEntries.changeRequestId, queued.id))
                  .all()
                  .reduce((sum, row) => sum + row.total, 0);
          if (existing + input.entries.length > input.maxEntries) {
            return refuse("request_full");
          }
          tx.insert(reviewHandoffs)
            .values({
              runId: input.runId,
              outcome: HANDED_OFF,
              findingCount: input.entries.length,
              decidedAt: input.at,
            })
            .run();
          if (queued !== undefined) {
            appendEntries(tx, queued.id, input.entries);
            return { kind: "appended" };
          }
          insertRequest(tx, {
            id: input.newRequestId,
            workItemId: input.workItemId,
            originRunId: input.originRunId,
            requestedAt: input.at,
            entries: input.entries,
          });
          return { kind: "created" };
        },
        { behavior: "immediate" },
      );
    },

    findByRunId(runId) {
      const row = db
        .select()
        .from(reviewHandoffs)
        .where(eq(reviewHandoffs.runId, runId))
        .get();
      return row === undefined ? undefined : toRecord(row);
    },

    listByWorkItem(workItemId) {
      return new Map(
        db
          .select({ handoff: reviewHandoffs })
          .from(reviewHandoffs)
          .innerJoin(runs, eq(runs.id, reviewHandoffs.runId))
          .where(eq(runs.workItemId, workItemId))
          .all()
          .map(({ handoff }) => [handoff.runId, toRecord(handoff)] as const),
      );
    },
  };
}
