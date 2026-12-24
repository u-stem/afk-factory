import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";

import type { PrePrReviewRepository } from "@/server/application/ports/pre-pr-review-repository";
import {
  isPrePrReviewFailureReason,
  isPrePrReviewForcedReason,
  isPrePrReviewSkipReason,
  type PrePrReview,
} from "@/server/domain/pre-pr-review";
import {
  isPrePrFixStopReason,
  PRE_PR_FINDING_ANSWERS,
  type PrePrFindingDecision,
  type PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  prePrLaterResolutions,
  prePrReviewFixes,
  prePrReviews,
  runs,
} from "@/server/infrastructure/db/schema";
import {
  parseStoredReviewReport,
  stringifyReviewReport,
} from "@/server/infrastructure/review-report";

type Row = typeof prePrReviews.$inferSelect;
type FixRow = typeof prePrReviewFixes.$inferSelect;

// 保存した、指摘ごとの扱い。形は domain の `PrePrFindingDecision` である。
// `unfixed` は理由を持たない。ほかは、エージェントが書いた理由を持つ。
const decisionsSchema = z.array(
  z.union([
    z.object({ status: z.literal("unfixed") }).strict(),
    z
      .object({
        status: z.enum(PRE_PR_FINDING_ANSWERS),
        reply: z.string(),
      })
      .strict(),
  ]),
);

/**
 * 保存した行から、直しの記録を読み戻す。
 *
 * 読み戻せない行(状態、結果、理由の値を知らない、結果と理由と新しい先頭の組が合わない、指摘ごとの扱いの形が合わない)は、
 * 何も残さなかった記録(`not_fixed`)で、理由が `unreadable_record`、指摘ごとの扱いが空のものにする。
 * 画面は、指摘ごとの扱いが足りない指摘に、扱いを出さない。ほかの記録と、実行の一覧と、PR を作る流れを、読めなくしないため。
 *
 * @param row 保存した行。
 * @param onUnreadable 読み戻せない行を見つけたときに呼ぶ。
 * @returns 直しの記録。
 */
function readPrePrReviewFix(
  row: FixRow,
  onUnreadable: (row: FixRow) => void,
): PrePrReviewFix {
  const base = {
    runId: row.runId,
    headSha: row.headSha,
    createdAt: row.createdAt,
  };
  if (row.state === "started") return { ...base, state: "started" };
  const unreadable = (): PrePrReviewFix => {
    onUnreadable(row);
    return {
      ...base,
      state: "finished",
      outcome: "not_fixed",
      reason: "unreadable_record",
      fixedHeadSha: null,
      findings: [],
      costUsd: row.costUsd,
      activeMs: row.activeMs,
    };
  };
  if (row.state !== "finished" || row.findings === null) return unreadable();
  let findings: readonly PrePrFindingDecision[];
  try {
    const parsed = decisionsSchema.safeParse(JSON.parse(row.findings));
    if (!parsed.success) return unreadable();
    findings = parsed.data;
  } catch {
    return unreadable();
  }
  const finished = {
    ...base,
    state: "finished" as const,
    findings,
    costUsd: row.costUsd,
    activeMs: row.activeMs,
  };
  if (
    row.outcome === "fixed" &&
    row.reason === null &&
    row.fixedHeadSha !== null
  ) {
    return {
      ...finished,
      outcome: "fixed",
      reason: null,
      fixedHeadSha: row.fixedHeadSha,
    };
  }
  if (
    row.outcome === "not_fixed" &&
    row.fixedHeadSha === null &&
    (row.reason === null || isPrePrFixStopReason(row.reason))
  ) {
    return {
      ...finished,
      outcome: "not_fixed",
      reason: row.reason,
      fixedHeadSha: null,
    };
  }
  return unreadable();
}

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
    ...(row.lastChild === true ? { lastChild: true } : {}),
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
  const loggedFixes = new Set<string>();

  function toFix(row: FixRow): PrePrReviewFix {
    return readPrePrReviewFix(row, () => {
      const key = `${row.runId}:${row.headSha}`;
      if (loggedFixes.has(key)) return;
      loggedFixes.add(key);
      // 行の中身は、エージェントが書いた文を含みうるので、記録しない。実行の ID だけを書く。
      console.error(`Unreadable pre-PR review fix record in run ${row.runId}`);
    });
  }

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

    startFix(fix) {
      db.insert(prePrReviewFixes)
        .values({
          runId: fix.runId,
          headSha: fix.headSha,
          state: "started",
          outcome: null,
          reason: null,
          fixedHeadSha: null,
          findings: null,
          costUsd: 0,
          activeMs: 0,
          createdAt: fix.createdAt,
        })
        .run();
    },

    finishFix(fix) {
      const values = {
        state: "finished",
        outcome: fix.outcome,
        reason: fix.reason,
        fixedHeadSha: fix.fixedHeadSha,
        findings: JSON.stringify(fix.findings),
        costUsd: fix.costUsd,
        activeMs: fix.activeMs,
      };
      // 途中の行の始めた時刻は、書き換えても残す。
      db.insert(prePrReviewFixes)
        .values({
          runId: fix.runId,
          headSha: fix.headSha,
          createdAt: fix.createdAt,
          ...values,
        })
        .onConflictDoUpdate({
          target: [prePrReviewFixes.runId, prePrReviewFixes.headSha],
          set: values,
        })
        .run();
    },

    dropStartedFix(runId, headSha) {
      db.delete(prePrReviewFixes)
        .where(
          and(
            eq(prePrReviewFixes.runId, runId),
            eq(prePrReviewFixes.headSha, headSha),
            eq(prePrReviewFixes.state, "started"),
          ),
        )
        .run();
    },

    listFixesByRun(runId) {
      return db
        .select()
        .from(prePrReviewFixes)
        .where(eq(prePrReviewFixes.runId, runId))
        .orderBy(
          asc(prePrReviewFixes.createdAt),
          sql`${prePrReviewFixes}.rowid`,
        )
        .all()
        .map(toFix);
    },

    saveLaterResolutions(runId, headSha, resolutions, at) {
      if (resolutions.length === 0) return;
      db.insert(prePrLaterResolutions)
        .values(
          resolutions.map(({ finding, commit }) => ({
            runId,
            headSha,
            finding,
            commitSha: commit,
            createdAt: at,
          })),
        )
        .onConflictDoUpdate({
          target: [
            prePrLaterResolutions.runId,
            prePrLaterResolutions.headSha,
            prePrLaterResolutions.finding,
          ],
          set: {
            commitSha: sql`excluded.commit_sha`,
            createdAt: sql`excluded.created_at`,
          },
        })
        .run();
    },

    listLaterResolutions(runId, headSha) {
      return db
        .select({
          finding: prePrLaterResolutions.finding,
          commit: prePrLaterResolutions.commitSha,
        })
        .from(prePrLaterResolutions)
        .where(
          and(
            eq(prePrLaterResolutions.runId, runId),
            eq(prePrLaterResolutions.headSha, headSha),
          ),
        )
        .orderBy(asc(prePrLaterResolutions.finding))
        .all();
    },

    listFixesByWorkItem(workItemId) {
      const grouped = new Map<string, PrePrReviewFix[]>();
      const rows = db
        .select({ fix: prePrReviewFixes })
        .from(prePrReviewFixes)
        .innerJoin(runs, eq(runs.id, prePrReviewFixes.runId))
        .where(eq(runs.workItemId, workItemId))
        .orderBy(
          asc(prePrReviewFixes.createdAt),
          sql`${prePrReviewFixes}.rowid`,
        )
        .all();
      for (const { fix } of rows) {
        const listed = grouped.get(fix.runId) ?? [];
        listed.push(toFix(fix));
        grouped.set(fix.runId, listed);
      }
      return grouped;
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
