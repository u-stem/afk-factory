import { asc, eq, sql } from "drizzle-orm";

import type { PrePrReviewRepository } from "@/server/application/ports/pre-pr-review-repository";
import {
  isPrePrReviewFailureReason,
  isPrePrReviewForcedReason,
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

/**
 * 保存した行から、PR 前のレビューの記録を読み戻す。
 *
 * 読み戻せない行(報告の形が合わない、結果や理由の値を知らない、結果と理由の組が合わない、対象にした理由の値を知らない)は、その記録の失敗(`unreadable_record`)にする。
 * ほかの記録と、実行の一覧と、PR を作る流れと、数字の集計を、読めなくしないため。
 *
 * @param row 保存した行。
 * @param onUnreadable 読み戻せない行を見つけたときに呼ぶ。行の中身は、エージェントが書いた文を含みうる。
 * @returns PR 前のレビューの記録。
 */
export function readPrePrReview(
  row: Row,
  onUnreadable: (row: Row) => void,
): PrePrReview {
  // 対象にした理由は、設定が理由なら NULL。値を知らないときは、読み戻せない行にする。
  const forcedReason =
    row.forcedReason === null || isPrePrReviewForcedReason(row.forcedReason)
      ? row.forcedReason
      : undefined;
  const base = {
    runId: row.runId,
    headSha: row.headSha,
    costUsd: row.costUsd,
    activeMs: row.activeMs,
    outsideReadCount: row.outsideReadCount,
    forcedReason: forcedReason ?? null,
    createdAt: row.createdAt,
  };
  const unreadable = (): PrePrReview => {
    onUnreadable(row);
    return {
      ...base,
      outcome: "failed",
      reason: "unreadable_record",
      report: null,
    };
  };
  if (forcedReason === undefined) return unreadable();
  if (row.outcome === "reviewed") {
    const stored = parseStoredReviewReport(row.report);
    return stored.kind === "report"
      ? { ...base, outcome: "reviewed", reason: null, report: stored.report }
      : unreadable();
  }
  if (row.outcome === "failed" && isPrePrReviewFailureReason(row.reason)) {
    return { ...base, outcome: "failed", reason: row.reason, report: null };
  }
  if (row.outcome === "skipped" && isPrePrReviewSkipReason(row.reason)) {
    return { ...base, outcome: "skipped", reason: row.reason, report: null };
  }
  return unreadable();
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
  // 読み戻せない行は、実行と先頭のコミットの組を覚え、1回だけ `console.error` に書く。読み直しのたびには書かない。
  const logged = new Set<string>();

  function toReview(row: Row): PrePrReview {
    return readPrePrReview(row, () => {
      const key = `${row.runId}:${row.headSha}`;
      if (logged.has(key)) return;
      logged.add(key);
      // 行の中身は、エージェントが書いた文を含みうるので、記録しない。実行の ID だけを書く。
      console.error(`Unreadable pre-PR review record in run ${row.runId}`);
    });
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
