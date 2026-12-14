import { asc, eq, sql } from "drizzle-orm";

import type { PrePrReviewRepository } from "@/server/application/ports/pre-pr-review-repository";
import {
  isPrePrReviewFailureReason,
  isPrePrReviewSkipReason,
  type PrePrReview,
} from "@/server/domain/pre-pr-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { prePrReviews, runs } from "@/server/infrastructure/db/schema";
import {
  parseStoredReviewReport,
  stringifyReviewReport,
} from "@/server/infrastructure/review-report";

type Row = typeof prePrReviews.$inferSelect;

// 記録した順に並べる。同じ時刻の記録は、足した順(rowid)に並べる。
const ORDER = [asc(prePrReviews.createdAt), sql`${prePrReviews}.rowid`];

function invalid(row: Row, field: string, value: string | null): Error {
  return new Error(
    `Invalid pre-PR review row of run ${row.runId}: ${field} ${value}`,
  );
}

/**
 * SQLite に保存する `PrePrReviewRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns PR 前のレビューの記録の保存先。
 */
export function createSqlitePrePrReviewRepository(
  db: AppDatabase,
): PrePrReviewRepository {
  // 読み戻せない報告は、実行と先頭のコミットの組を覚え、1回だけ `console.error` に書く。読み直しのたびには書かない。
  const logged = new Set<string>();

  function toReview(row: Row): PrePrReview {
    const base = {
      runId: row.runId,
      headSha: row.headSha,
      costUsd: row.costUsd,
      activeMs: row.activeMs,
      createdAt: row.createdAt,
    };
    if (row.outcome === "reviewed") {
      const stored = parseStoredReviewReport(row.report);
      if (stored.kind === "report") {
        return {
          ...base,
          outcome: "reviewed",
          reason: null,
          report: stored.report,
        };
      }
      const key = `${row.runId}:${row.headSha}`;
      if (!logged.has(key)) {
        logged.add(key);
        // 報告の中身は、エージェントが書いた文なので、記録しない。実行の ID だけを書く。
        console.error(`Unreadable pre-PR review report in run ${row.runId}`);
      }
      // 読み戻せない報告は、その記録の失敗にする。ほかの記録と一覧を、読めなくしないため。
      return {
        ...base,
        outcome: "failed",
        reason: "unreadable_record",
        report: null,
      };
    }
    if (row.outcome === "failed" && isPrePrReviewFailureReason(row.reason)) {
      return { ...base, outcome: "failed", reason: row.reason, report: null };
    }
    if (row.outcome === "skipped" && isPrePrReviewSkipReason(row.reason)) {
      return { ...base, outcome: "skipped", reason: row.reason, report: null };
    }
    throw row.outcome === "failed" || row.outcome === "skipped"
      ? invalid(row, "reason", row.reason)
      : invalid(row, "outcome", row.outcome);
  }

  return {
    record(review) {
      db.insert(prePrReviews)
        .values({
          ...review,
          report:
            review.report === null
              ? null
              : stringifyReviewReport(review.report),
        })
        .run();
    },

    listByRun(runId) {
      return db
        .select()
        .from(prePrReviews)
        .where(eq(prePrReviews.runId, runId))
        .orderBy(...ORDER)
        .all()
        .map(toReview);
    },

    listByWorkItem(workItemId) {
      const grouped = new Map<string, PrePrReview[]>();
      const rows = db
        .select({ review: prePrReviews })
        .from(prePrReviews)
        .innerJoin(runs, eq(runs.id, prePrReviews.runId))
        .where(eq(runs.workItemId, workItemId))
        .orderBy(...ORDER)
        .all();
      for (const { review } of rows) {
        const listed = grouped.get(review.runId) ?? [];
        listed.push(toReview(review));
        grouped.set(review.runId, listed);
      }
      return grouped;
    },
  };
}
