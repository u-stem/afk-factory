import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";

import type {
  FixRereviewRead,
  FixRereviewState,
  FixRereviewStore,
} from "@/server/application/ports/fix-rereview-store";
import { isFixRereviewOutcome } from "@/server/domain/finding-fix-rereview";
import type { ReviewTrigger } from "@/server/domain/pull-request-review";
import {
  isWorkItemStatus,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubPullRequests,
  pullRequestReviews,
  reviewFindingHandoffs,
  reviewHandoffs,
  runs,
  workItems,
} from "@/server/infrastructure/db/schema";
import { recordStatusChange } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

// 値は domain が決める(`HandoffOutcome`、`FixRereviewOutcome`、`ReviewTrigger`、`StatusChangeReason`、`RunResult`)。
const HANDED_OFF = "handed_off";
const STARTED = "started";
const FIX_TRIGGER: ReviewTrigger = "fix";
const REREVIEW: StatusChangeReason = "rereview";
const SUCCEEDED = "succeeded";

function invalid(id: string, field: string): never {
  throw new Error(`Invalid fix re-review row ${id}: ${field} invalid_value`);
}

/**
 * SQLite に保存する `FixRereviewStore` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 修正の実行が push した後の再レビューの、判断と書き込みの保存先。
 */
export function createSqliteFixRereviewStore(
  db: AppDatabase,
): FixRereviewStore {
  // 指摘を運んで、成功して push した修正の実行のうち、終わりの新しいもの。
  function fixRunOf(reviewRunId: string) {
    return db
      .select({
        id: runs.id,
        pushedSha: runs.pushedSha,
        finishedAt: runs.finishedAt,
        workItemId: runs.workItemId,
      })
      .from(reviewFindingHandoffs)
      .innerJoin(
        changeRequestEntries,
        eq(changeRequestEntries.id, reviewFindingHandoffs.entryId),
      )
      .innerJoin(
        changeRequests,
        eq(changeRequests.id, changeRequestEntries.changeRequestId),
      )
      .innerJoin(runs, eq(runs.id, changeRequests.runId))
      .where(
        and(
          eq(reviewFindingHandoffs.reviewRunId, reviewRunId),
          eq(runs.result, SUCCEEDED),
          isNotNull(runs.pushedSha),
          isNotNull(runs.finishedAt),
        ),
      )
      .orderBy(desc(runs.finishedAt), desc(runs.id))
      .get();
  }

  // レビューの項目の、いちばん新しい実行。開始の新しい順、回数の大きい順の先頭(`listByWorkItem`)。
  function latestRunId(workItemId: string): string | undefined {
    return db
      .select({ id: runs.id })
      .from(runs)
      .where(eq(runs.workItemId, workItemId))
      .orderBy(desc(runs.startedAt), desc(runs.attempt))
      .get()?.id;
  }

  // 判断していない指摘を読む。`only` があれば、そのレビューの実行だけ。値が正しくない行は、その行だけ `invalid` にする。
  function readUndecided(only?: string): FixRereviewRead[] {
    const rows = db
      .select({
        reviewRunId: reviewHandoffs.runId,
        reviewItemId: workItems.id,
        reviewStatus: workItems.status,
        reviewReport: runs.reviewReport,
        pullRequestId: githubPullRequests.githubNodeId,
        repository: githubPullRequests.repositoryFullName,
        number: githubPullRequests.number,
        url: githubPullRequests.url,
        pullRequestItemId: githubPullRequests.workItemId,
      })
      .from(reviewHandoffs)
      .innerJoin(runs, eq(runs.id, reviewHandoffs.runId))
      .innerJoin(workItems, eq(workItems.id, runs.workItemId))
      .innerJoin(pullRequestReviews, eq(pullRequestReviews.runId, runs.id))
      .innerJoin(
        githubPullRequests,
        eq(githubPullRequests.githubNodeId, pullRequestReviews.githubNodeId),
      )
      .where(
        and(
          eq(reviewHandoffs.outcome, HANDED_OFF),
          isNull(reviewHandoffs.fixRereviewOutcome),
          isNull(workItems.deletedAt),
          only === undefined ? undefined : eq(reviewHandoffs.runId, only),
        ),
      )
      .orderBy(asc(runs.finishedAt), asc(runs.id))
      .all();
    // 並べ替えの鍵は、修正の実行が終わった時刻。値が正しくない行は、先頭に置く。
    const reads: { readonly at: number; readonly read: FixRereviewRead }[] = [];
    for (const row of rows) {
      const fix = fixRunOf(row.reviewRunId);
      if (
        fix === undefined ||
        fix.pushedSha === null ||
        fix.finishedAt === null
      ) {
        continue;
      }
      try {
        if (!isWorkItemStatus(row.reviewStatus)) {
          return invalid(row.reviewRunId, "review_status");
        }
        const origin = db
          .select({ status: workItems.status, deletedAt: workItems.deletedAt })
          .from(workItems)
          .where(eq(workItems.id, fix.workItemId))
          .get();
        let originStatus: WorkItemStatus | null = null;
        if (origin !== undefined && origin.deletedAt === null) {
          if (!isWorkItemStatus(origin.status)) {
            return invalid(row.reviewRunId, "origin_status");
          }
          originStatus = origin.status;
        }
        const stored = parseStoredReviewReport(row.reviewReport);
        reads.push({
          at: fix.finishedAt.getTime(),
          read: {
            kind: "candidate",
            candidate: {
              reviewRunId: row.reviewRunId,
              reviewItemId: row.reviewItemId,
              reviewStatus: row.reviewStatus,
              currentReview:
                latestRunId(row.reviewItemId) === row.reviewRunId &&
                row.pullRequestItemId === row.reviewItemId,
              pullRequest: {
                id: row.pullRequestId,
                repository: row.repository,
                number: row.number,
                url: row.url,
              },
              fixRun: {
                id: fix.id,
                pushedSha: fix.pushedSha,
                finishedAt: fix.finishedAt,
              },
              originStatus,
              findingCount:
                stored.kind === "report" ? stored.report.findings.length : 0,
            },
          },
        });
      } catch (error) {
        reads.push({
          at: 0,
          read: { kind: "invalid", reviewRunId: row.reviewRunId, error },
        });
      }
    }
    return reads
      .toSorted((left, right) => left.at - right.at)
      .map(({ read }) => read);
  }

  return {
    listUndecided: () => readUndecided(),

    findUndecided(reviewRunId) {
      const read = readUndecided(reviewRunId)[0];
      if (read?.kind === "invalid") throw read.error;
      return read?.candidate;
    },

    refuse({ reviewRunId, fixRunId, reason, at }) {
      return (
        db
          .update(reviewHandoffs)
          .set({
            fixRereviewOutcome: reason,
            fixRereviewRunId: fixRunId,
            fixRereviewDecidedAt: at,
          })
          .where(
            and(
              eq(reviewHandoffs.runId, reviewRunId),
              eq(reviewHandoffs.outcome, HANDED_OFF),
              isNull(reviewHandoffs.fixRereviewOutcome),
            ),
          )
          .returning({ runId: reviewHandoffs.runId })
          .all().length > 0
      );
    },

    start({ reviewRunId, fixRunId, reviewItemId, pullRequestId, at }) {
      // 項目を移すのと、判断を書くのは、1つのトランザクションにする。IMMEDIATE で始める理由は、`move` と同じ。
      // 移せなければ、何も書かない。
      return db.transaction(
        (tx) => {
          const undecided = tx
            .select({ runId: reviewHandoffs.runId })
            .from(reviewHandoffs)
            .where(
              and(
                eq(reviewHandoffs.runId, reviewRunId),
                eq(reviewHandoffs.outcome, HANDED_OFF),
                isNull(reviewHandoffs.fixRereviewOutcome),
              ),
            )
            .get();
          if (undecided === undefined) return "already";
          const moved = tx
            .update(workItems)
            .set({ status: "todo", finishedAt: null })
            .where(
              and(
                eq(workItems.id, reviewItemId),
                eq(workItems.status, "reported"),
                isNull(workItems.deletedAt),
              ),
            )
            .returning({ id: workItems.id })
            .all();
          if (moved.length === 0) return "item_moved";
          recordStatusChange(tx, reviewItemId, "reported", "todo", {
            at,
            actor: "factory",
            reason: REREVIEW,
            runId: null,
          });
          tx.update(githubPullRequests)
            .set({ rereviewTrigger: FIX_TRIGGER })
            .where(eq(githubPullRequests.githubNodeId, pullRequestId))
            .run();
          tx.update(reviewHandoffs)
            .set({
              fixRereviewOutcome: STARTED,
              fixRereviewRunId: fixRunId,
              fixRereviewDecidedAt: at,
            })
            .where(eq(reviewHandoffs.runId, reviewRunId))
            .run();
          return "started";
        },
        { behavior: "immediate" },
      );
    },

    listByWorkItem(workItemId) {
      const states = new Map<string, FixRereviewState>();
      const rows = db
        .select({
          runId: reviewHandoffs.runId,
          outcome: reviewHandoffs.fixRereviewOutcome,
        })
        .from(reviewHandoffs)
        .innerJoin(runs, eq(runs.id, reviewHandoffs.runId))
        .where(
          and(
            eq(runs.workItemId, workItemId),
            eq(reviewHandoffs.outcome, HANDED_OFF),
          ),
        )
        .all();
      for (const row of rows) {
        if (row.outcome === null) {
          if (fixRunOf(row.runId) !== undefined) {
            states.set(row.runId, { kind: "pending" });
          }
        } else if (isFixRereviewOutcome(row.outcome)) {
          states.set(row.runId, { kind: "decided", outcome: row.outcome });
        } else {
          return invalid(row.runId, "fix_rereview_outcome");
        }
      }
      return states;
    },
  };
}
