import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
} from "drizzle-orm";

import type {
  FixRereviewRead,
  FixRereviewState,
  FixRereviewStore,
} from "@/server/application/ports/fix-rereview-store";
import {
  isChangeRequestReplyKind,
  saysFixed,
} from "@/server/domain/change-request";
import {
  type FixRereviewOutcome,
  isFixRereviewOutcome,
  type NitsFixFacts,
} from "@/server/domain/finding-fix-rereview";
import type {
  ReviewReport,
  ReviewTrigger,
} from "@/server/domain/pull-request-review";
import {
  isWorkItemStatus,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import type {
  StatusActor,
  StatusChangeReason,
} from "@/server/domain/work-item-status";
import { readConflictResolutions } from "@/server/infrastructure/db/conflict-resolution-reads";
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
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { recordStatusChange } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { parseStoredReviewReport } from "@/server/infrastructure/review-report";

type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

// 値は domain が決める(`HandoffOutcome`、`FixRereviewOutcome`、`ReviewTrigger`、`StatusChangeReason`、`RunResult`)。
const HANDED_OFF = "handed_off";
const STARTED = "started";
const FIX_TRIGGER: ReviewTrigger = "fix";
const REREVIEW: StatusChangeReason = "rereview";
const NITS_FIXED: FixRereviewOutcome = "nits_fixed";
const REVIEW_NITS_FIXED: StatusChangeReason = "review_nits_fixed";
const REREVIEW_REQUESTED: StatusChangeReason = "rereview_requested";
// 元の項目の履歴で、PR の終わりを取り込んだことを表す理由。
const PULL_REQUEST_ENDED: readonly StatusChangeReason[] = [
  "pr_merged",
  "pr_closed",
];
const SUCCEEDED = "succeeded";

function invalidRow(id: string, field: string): Error {
  return new Error(`Invalid fix re-review row ${id}: ${field} invalid_value`);
}

function invalid(id: string, field: string): never {
  throw invalidRow(id, field);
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
        conflictHeadSha: runs.conflictHeadSha,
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

  // 報告が結果を書いた、前のレビューの指摘の件数。前のレビューの結果を渡していなければ 0。報告を読めなければ null。
  function previousFindingCount(report: ReviewReport): number | null {
    if (report.previous === null) return 0;
    const previous = db
      .select({ reviewReport: runs.reviewReport })
      .from(pullRequestReviews)
      .innerJoin(runs, eq(runs.id, pullRequestReviews.runId))
      .where(eq(pullRequestReviews.id, report.previous.reviewId))
      .get();
    const stored = parseStoredReviewReport(previous?.reviewReport ?? null);
    return stored.kind === "report" ? stored.report.findings.length : null;
  }

  // 修正の実行が運んだ中身のすべて。このレビューの指摘でない中身は、位置を null にする。
  function carriedEntries(
    fixRunId: string,
    reviewRunId: string,
  ): NitsFixFacts["entries"] {
    return db
      .select({
        reviewRunId: reviewFindingHandoffs.reviewRunId,
        findingIndex: reviewFindingHandoffs.findingIndex,
        replyKind: changeRequestEntries.replyKind,
        replyBody: changeRequestEntries.replyBody,
      })
      .from(changeRequestEntries)
      .innerJoin(
        changeRequests,
        eq(changeRequests.id, changeRequestEntries.changeRequestId),
      )
      .leftJoin(
        reviewFindingHandoffs,
        eq(reviewFindingHandoffs.entryId, changeRequestEntries.id),
      )
      .where(eq(changeRequests.runId, fixRunId))
      .all()
      .map((entry) => ({
        findingIndex:
          entry.reviewRunId === reviewRunId ? entry.findingIndex : null,
        // 上限に達して書けなかった返事は、直したと言っていないので、再レビューを省かせない。
        fixed:
          entry.replyKind !== null &&
          isChangeRequestReplyKind(entry.replyKind) &&
          saysFixed({ kind: entry.replyKind, body: entry.replyBody ?? "" }),
      }));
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
        relabelPendingAt: githubPullRequests.relabelPendingAt,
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
      const { pushedSha } = fix;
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
        const report = stored.kind === "report" ? stored.report : null;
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
                pushedSha,
                finishedAt: fix.finishedAt,
              },
              originStatus,
              findingCount: report === null ? 0 : report.findings.length,
              nitsFix: {
                report,
                previousFindingCount:
                  report === null ? null : previousFindingCount(report),
                entries: carriedEntries(fix.id, row.reviewRunId),
                // 修正の push の後に、解消の実行が先頭を進めていれば、再レビューを省かせない。
                resolvedConflict:
                  fix.conflictHeadSha !== null ||
                  readConflictResolutions(db, row.repository, row.number).some(
                    ({ headSha }) => headSha === pushedSha,
                  ),
                relabelKept: row.relabelPendingAt !== null,
              },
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

  // 再レビューの受け取り待ちを、PR に書く。
  function awaitRereview(tx: Transaction, pullRequestId: string): void {
    tx.update(githubPullRequests)
      .set({ rereviewTrigger: FIX_TRIGGER })
      .where(eq(githubPullRequests.githubNodeId, pullRequestId))
      .run();
  }

  // 判断を書き、レビューの項目を移す。1つのトランザクションにする。IMMEDIATE で始める理由は、`move` と同じ。
  // 判断が `move.from` のものでないか、項目を移せなければ、何も書かない。
  function decideAndMove(
    input: {
      readonly reviewRunId: string;
      readonly fixRunId: string;
      readonly reviewItemId: string;
      readonly at: Date;
    },
    move: {
      /** 今の判断と項目の状態。判断が null なら、まだ判断していない。 */
      readonly from: {
        readonly outcome: FixRereviewOutcome | null;
        readonly status: "reported" | "done";
      };
      readonly actor: StatusActor;
      readonly outcome: FixRereviewOutcome;
      readonly status: "todo" | "done";
      readonly reason: StatusChangeReason;
      /** 同じトランザクションで、ほかに書くもの。 */
      readonly also?: (tx: Transaction) => void;
    },
  ): "moved" | "already" | "item_moved" {
    const { reviewRunId, fixRunId, reviewItemId, at } = input;
    return db.transaction(
      (tx) => {
        const { from } = move;
        const decidable = tx
          .select({ runId: reviewHandoffs.runId })
          .from(reviewHandoffs)
          .where(
            and(
              eq(reviewHandoffs.runId, reviewRunId),
              eq(reviewHandoffs.outcome, HANDED_OFF),
              from.outcome === null
                ? isNull(reviewHandoffs.fixRereviewOutcome)
                : eq(reviewHandoffs.fixRereviewOutcome, from.outcome),
            ),
          )
          .get();
        if (decidable === undefined) return "already";
        const moved = tx
          .update(workItems)
          .set({
            status: move.status,
            finishedAt: move.status === "done" ? at : null,
          })
          .where(
            and(
              eq(workItems.id, reviewItemId),
              eq(workItems.status, from.status),
              isNull(workItems.deletedAt),
            ),
          )
          .returning({ id: workItems.id })
          .all();
        if (moved.length === 0) return "item_moved";
        recordStatusChange(tx, reviewItemId, from.status, move.status, {
          at,
          actor: move.actor,
          reason: move.reason,
          runId: null,
        });
        move.also?.(tx);
        tx.update(reviewHandoffs)
          .set({
            fixRereviewOutcome: move.outcome,
            fixRereviewRunId: fixRunId,
            fixRereviewDecidedAt: at,
          })
          .where(eq(reviewHandoffs.runId, reviewRunId))
          .run();
        return "moved";
      },
      { behavior: "immediate" },
    );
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

    start({ pullRequestId, ...input }) {
      const result = decideAndMove(input, {
        from: { outcome: null, status: "reported" },
        actor: "factory",
        outcome: STARTED,
        status: "todo",
        reason: REREVIEW,
        also: (tx) => awaitRereview(tx, pullRequestId),
      });
      return result === "moved" ? "started" : result;
    },

    restart({ pullRequestId, ...input }) {
      const result = decideAndMove(input, {
        from: { outcome: NITS_FIXED, status: "done" },
        actor: "human",
        outcome: STARTED,
        status: "todo",
        reason: REREVIEW_REQUESTED,
        also: (tx) => awaitRereview(tx, pullRequestId),
      });
      return result === "moved" ? "started" : result;
    },

    findSkipped(reviewItemId) {
      const last = db
        .select({ reason: workItemStatusChanges.reason })
        .from(workItemStatusChanges)
        .where(eq(workItemStatusChanges.workItemId, reviewItemId))
        .orderBy(desc(workItemStatusChanges.id))
        .get();
      if (last?.reason !== REVIEW_NITS_FIXED) return undefined;
      const row = db
        .select({
          reviewRunId: reviewHandoffs.runId,
          fixRunId: reviewHandoffs.fixRereviewRunId,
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
            eq(workItems.id, reviewItemId),
            eq(workItems.status, "done"),
            isNull(workItems.deletedAt),
            eq(reviewHandoffs.outcome, HANDED_OFF),
            eq(reviewHandoffs.fixRereviewOutcome, NITS_FIXED),
          ),
        )
        .orderBy(desc(reviewHandoffs.fixRereviewDecidedAt))
        .get();
      // 元の項目を完全に消すと、修正の実行も消える。push したコミットが分からないので、頼めない。
      if (row === undefined || row.fixRunId === null) return undefined;
      const fix = db
        .select({
          pushedSha: runs.pushedSha,
          finishedAt: runs.finishedAt,
          workItemId: runs.workItemId,
        })
        .from(runs)
        .where(eq(runs.id, row.fixRunId))
        .get();
      if (fix === undefined || fix.pushedSha === null) return undefined;
      // 修正の実行は、元の項目の今の PR に push した。その後に取り込んだ PR の終わりは、この PR のものである。
      const ended =
        fix.finishedAt !== null &&
        db
          .select({ id: workItemStatusChanges.id })
          .from(workItemStatusChanges)
          .where(
            and(
              eq(workItemStatusChanges.workItemId, fix.workItemId),
              inArray(workItemStatusChanges.reason, [...PULL_REQUEST_ENDED]),
              gte(workItemStatusChanges.changedAt, fix.finishedAt),
            ),
          )
          .get() !== undefined;
      return {
        reviewRunId: row.reviewRunId,
        reviewItemId,
        currentReview:
          latestRunId(reviewItemId) === row.reviewRunId &&
          row.pullRequestItemId === reviewItemId,
        pullRequest: {
          id: row.pullRequestId,
          repository: row.repository,
          number: row.number,
          url: row.url,
        },
        fixRun: { id: row.fixRunId, pushedSha: fix.pushedSha },
        pullRequestEnded: ended,
      };
    },

    finishWithoutRereview(input) {
      const result = decideAndMove(input, {
        from: { outcome: null, status: "reported" },
        actor: "factory",
        outcome: NITS_FIXED,
        status: "done",
        reason: REVIEW_NITS_FIXED,
      });
      return result === "moved" ? "finished" : result;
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
          states.set(row.runId, {
            kind: "invalid",
            error: invalidRow(row.runId, "fix_rereview_outcome"),
          });
        }
      }
      return states;
    },
  };
}
