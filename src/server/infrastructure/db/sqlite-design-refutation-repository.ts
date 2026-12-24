import { eq } from "drizzle-orm";

import type { DesignRefutationRepository } from "@/server/application/ports/design-refutation-repository";
import {
  type DesignRefutation,
  isRefutationAnswerStop,
  isRefutationFailureReason,
  isRefutationSkipReason,
  type RefutationResult,
} from "@/server/domain/design-refutation";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runDesignRefutations, runs } from "@/server/infrastructure/db/schema";
import { insertRunDesign } from "@/server/infrastructure/db/sqlite-run-design-repository";
import {
  parseStoredDesign,
  stringifyDesign,
} from "@/server/infrastructure/design-format";
import {
  parseStoredDropped,
  parseStoredObjections,
} from "@/server/infrastructure/design-refutation-format";

type Row = typeof runDesignRefutations.$inferSelect;

// 終えた行の結果を読み戻す。値を知らないか、組が合わなければ undefined。
function readResult(row: Row): RefutationResult | undefined {
  const { outcome, reason, answerStop } = row;
  if (outcome === "failed" && isRefutationFailureReason(reason)) {
    return { outcome, reason };
  }
  if (outcome === "skipped" && isRefutationSkipReason(reason)) {
    return { outcome, reason };
  }
  const objections = parseStoredObjections(row.objections);
  const dropped = parseStoredDropped(row.dropped);
  if (
    outcome !== "refuted" ||
    reason !== null ||
    objections === undefined ||
    dropped === undefined ||
    (answerStop !== null && !isRefutationAnswerStop(answerStop))
  ) {
    return undefined;
  }
  return { outcome, reason, objections, dropped, answerStop };
}

// 途中の行を読み戻す。読めなければ undefined。
function readDraft(row: Row): DesignRefutation | undefined {
  const draft = parseStoredDesign(row.draft);
  if (draft === undefined) return undefined;
  const base = {
    runId: row.runId,
    draft,
    draftCostUsd: row.draftCostUsd,
    draftActiveMs: row.draftActiveMs,
    createdAt: row.createdAt,
  };
  if (row.state === "drafted") return { state: "drafted", ...base };
  const objections = parseStoredObjections(row.objections);
  const dropped = parseStoredDropped(row.dropped);
  return row.state === "objected" &&
    objections !== undefined &&
    dropped !== undefined
    ? {
        state: "objected",
        ...base,
        objections: objections.map(({ answer: _answer, ...rest }) => rest),
        dropped,
      }
    : undefined;
}

/**
 * SQLite に保存する `DesignRefutationRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 設計の反証の記録の保存先。
 */
export function createSqliteDesignRefutationRepository(
  db: AppDatabase,
): DesignRefutationRepository {
  // 読み戻せない行は、実行の ID を覚え、1回だけ `console.error` に書く。行の中身は、エージェントが書いた文なので、書かない。
  const logged = new Set<string>();
  const logUnreadable = (runId: string) => {
    if (logged.has(runId)) return;
    logged.add(runId);
    console.error(`Unreadable design refutation record in run ${runId}`);
  };

  function toRefutation(row: Row): DesignRefutation | undefined {
    if (row.state === "finished") {
      const result = readResult(row);
      if (result === undefined) logUnreadable(row.runId);
      return {
        state: "finished",
        runId: row.runId,
        createdAt: row.createdAt,
        costUsd: row.costUsd,
        activeMs: row.activeMs,
        ...(result ?? { outcome: "failed", reason: "unreadable_record" }),
      };
    }
    const draft = readDraft(row);
    if (draft === undefined) logUnreadable(row.runId);
    return draft;
  }

  return {
    findByRun(runId) {
      const row = db
        .select()
        .from(runDesignRefutations)
        .where(eq(runDesignRefutations.runId, runId))
        .get();
      return row === undefined ? undefined : toRefutation(row);
    },

    listByWorkItem(workItemId) {
      const rows = db
        .select({ refutation: runDesignRefutations })
        .from(runDesignRefutations)
        .innerJoin(runs, eq(runs.id, runDesignRefutations.runId))
        .where(eq(runs.workItemId, workItemId))
        .all();
      return new Map(
        rows.flatMap(({ refutation: row }) => {
          const refutation = toRefutation(row);
          return refutation?.state === "finished"
            ? [[row.runId, refutation] as const]
            : [];
        }),
      );
    },

    start({ runId, draft, draftCostUsd, draftActiveMs, createdAt }) {
      const values = {
        state: "drafted",
        draft: stringifyDesign(draft),
        draftCostUsd,
        draftActiveMs,
        objections: null,
        dropped: null,
        outcome: null,
        reason: null,
        answerStop: null,
        costUsd: 0,
        activeMs: 0,
        createdAt,
      };
      db.insert(runDesignRefutations)
        .values({ runId, ...values })
        .onConflictDoUpdate({
          target: runDesignRefutations.runId,
          set: values,
        })
        .run();
    },

    recordObjections(runId, { objections, dropped }) {
      db.update(runDesignRefutations)
        .set({
          state: "objected",
          objections: JSON.stringify(
            objections.map((objection) => ({ ...objection, answer: null })),
          ),
          dropped: JSON.stringify(dropped),
        })
        .where(eq(runDesignRefutations.runId, runId))
        .run();
    },

    finish(refutation, design) {
      const { runId, outcome, reason, costUsd, activeMs } = refutation;
      db.transaction((tx) => {
        tx.update(runDesignRefutations)
          .set({
            state: "finished",
            outcome,
            reason,
            costUsd,
            activeMs,
            ...(refutation.outcome === "refuted"
              ? {
                  objections: JSON.stringify(refutation.objections),
                  dropped: JSON.stringify(refutation.dropped),
                  answerStop: refutation.answerStop,
                }
              : {}),
          })
          .where(eq(runDesignRefutations.runId, runId))
          .run();
        insertRunDesign(tx, design);
      });
    },
  };
}
