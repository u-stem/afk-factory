import { and, asc, eq } from "drizzle-orm";

import type {
  CoordinationRecord,
  ReviewedHead,
  ReviewReaderRepository,
} from "@/server/application/ports/review-reader-repository";
import { isPrePrReviewFailureReason } from "@/server/domain/pre-pr-review";
import {
  isReviewAspect,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import type { Coordination } from "@/server/domain/review-coordination";
import type {
  PlannedReader,
  ReviewReader,
} from "@/server/domain/review-readers";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  prePrReviewCoordinations,
  prePrReviewReaders,
} from "@/server/infrastructure/db/schema";
import {
  parseStoredDroppedFindings,
  parseStoredMergedFindings,
} from "@/server/infrastructure/review-coordination";
import {
  parseStoredReviewReport,
  stringifyReviewReport,
} from "@/server/infrastructure/review-report";

type ReaderRow = typeof prePrReviewReaders.$inferSelect;
type CoordinationRow = typeof prePrReviewCoordinations.$inferSelect;

/**
 * 保存した、読み手の観点を読み戻す。
 *
 * 観点は、空白で区切って残す。ID は、空白を含まない。
 *
 * @param text `pre_pr_review_readers.aspects` の値。
 * @returns 観点。知らない ID は除く。
 */
export function readAspects(text: string): readonly ReviewAspect[] {
  return text.split(" ").filter(isReviewAspect);
}

// 終えた行の結果を読み戻す。値を知らないか、組が合わなければ undefined。
function readReader(row: ReaderRow): ReviewReader | undefined {
  const { index, costUsd, activeMs, outcome, reason } = row;
  const base = { index, aspects: readAspects(row.aspects), costUsd, activeMs };
  if (outcome === "not_started") {
    return { ...base, outcome, reason: null, report: null };
  }
  if (outcome === "failed" && isPrePrReviewFailureReason(reason)) {
    return { ...base, outcome, reason, report: null };
  }
  const stored = parseStoredReviewReport(row.report);
  return outcome === "finished" && stored.kind === "report"
    ? { ...base, outcome, reason: null, report: stored.report }
    : undefined;
}

function readCoordination(row: CoordinationRow): Coordination | undefined {
  const { outcome, reason } = row;
  if (outcome === "not_started") return { outcome };
  if (outcome === "failed" && isPrePrReviewFailureReason(reason)) {
    return { outcome, reason };
  }
  const dropped = parseStoredDroppedFindings(row.dropped);
  const merged = parseStoredMergedFindings(row.merged);
  return outcome === "finished" && dropped !== undefined && merged !== undefined
    ? { outcome, dropped, merged }
    : undefined;
}

/**
 * SQLite に保存する `ReviewReaderRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns PR 前のレビューの、読み手とまとめ役の記録の保存先。
 */
export function createSqliteReviewReaderRepository(
  db: AppDatabase,
): ReviewReaderRepository {
  // 読み戻せない行は、実行の ID を覚え、1回だけ `console.error` に書く。行の中身は、エージェントが書いた文を含みうるので、書かない。
  const logged = new Set<string>();
  const logUnreadable = (runId: string) => {
    if (logged.has(runId)) return;
    logged.add(runId);
    console.error(`Unreadable pre-PR review reader record in run ${runId}`);
  };
  const readersAt = ({ runId, headSha }: ReviewedHead) =>
    and(
      eq(prePrReviewReaders.runId, runId),
      eq(prePrReviewReaders.headSha, headSha),
    );

  return {
    plan({ runId, headSha }, readers, createdAt) {
      db.insert(prePrReviewReaders)
        .values(
          readers.map((aspects, index) => ({
            runId,
            headSha,
            index,
            aspects: aspects.join(" "),
            costUsd: 0,
            activeMs: 0,
            createdAt,
          })),
        )
        .run();
    },

    finish(at, reader) {
      const { index, outcome, reason, costUsd, activeMs } = reader;
      const updated = db
        .update(prePrReviewReaders)
        .set({
          outcome,
          reason,
          report:
            reader.report === null
              ? null
              : stringifyReviewReport(reader.report),
          costUsd,
          activeMs,
        })
        .where(and(readersAt(at), eq(prePrReviewReaders.index, index)))
        .returning({ index: prePrReviewReaders.index })
        .all();
      if (updated.length === 0) {
        throw new Error(`The run ${at.runId} has no planned reader ${index}`);
      }
    },

    list(at) {
      return db
        .select()
        .from(prePrReviewReaders)
        .where(readersAt(at))
        .orderBy(asc(prePrReviewReaders.index))
        .all()
        .map((row): PlannedReader | ReviewReader => {
          const { index, costUsd, activeMs } = row;
          const aspects = readAspects(row.aspects);
          if (row.outcome === null) {
            return { index, aspects, outcome: "planned" };
          }
          const reader = readReader(row);
          if (reader !== undefined) return reader;
          logUnreadable(row.runId);
          return {
            index,
            aspects,
            costUsd,
            activeMs,
            outcome: "failed",
            reason: "unreadable_record",
            report: null,
          };
        });
    },

    saveCoordination({ runId, headSha }, { coordination, costUsd, activeMs }) {
      const values = {
        outcome: coordination.outcome,
        reason: coordination.outcome === "failed" ? coordination.reason : null,
        dropped:
          coordination.outcome === "finished"
            ? JSON.stringify(coordination.dropped)
            : null,
        merged:
          coordination.outcome === "finished"
            ? JSON.stringify(coordination.merged)
            : null,
        costUsd,
        activeMs,
      };
      db.insert(prePrReviewCoordinations)
        .values({ runId, headSha, ...values })
        .onConflictDoUpdate({
          target: [
            prePrReviewCoordinations.runId,
            prePrReviewCoordinations.headSha,
          ],
          set: values,
        })
        .run();
    },

    findCoordination({ runId, headSha }): CoordinationRecord | undefined {
      const row = db
        .select()
        .from(prePrReviewCoordinations)
        .where(
          and(
            eq(prePrReviewCoordinations.runId, runId),
            eq(prePrReviewCoordinations.headSha, headSha),
          ),
        )
        .get();
      if (row === undefined) return undefined;
      const coordination = readCoordination(row);
      if (coordination === undefined) logUnreadable(runId);
      return {
        coordination: coordination ?? {
          outcome: "failed",
          reason: "unreadable_record",
        },
        costUsd: row.costUsd,
        activeMs: row.activeMs,
      };
    },
  };
}
