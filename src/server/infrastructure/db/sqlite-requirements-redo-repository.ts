import { asc, count, eq } from "drizzle-orm";

import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { requirementsRedos, runs } from "@/server/infrastructure/db/schema";

// 保存した入口の値を、確かめて読む。
const toRedo = (row: typeof requirementsRedos.$inferSelect) => ({
  ...row,
  entry: storedDecisionEntry(row.entry),
});

/**
 * SQLite に保存する `GateRedoRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 要件のやり直しの保存先。
 */
export function createSqliteRequirementsRedoRepository(
  db: AppDatabase,
): GateRedoRepository {
  return {
    findByRun(runId) {
      const row = db
        .select()
        .from(requirementsRedos)
        .where(eq(requirementsRedos.runId, runId))
        .get();
      return row === undefined ? undefined : toRedo(row);
    },

    listByWorkItem(workItemId) {
      const rows = db
        .select({ redo: requirementsRedos })
        .from(requirementsRedos)
        .innerJoin(runs, eq(runs.id, requirementsRedos.runId))
        .where(eq(runs.workItemId, workItemId))
        .all();
      return new Map(
        rows.map(({ redo }) => [redo.runId, toRedo(redo)] as const),
      );
    },

    listInFlow(ownerRunId) {
      // 並びは、新しい実行の回(`runs.attempt`)で決める。頼んだ時刻で決めると、時計が戻ったときに、頼んだ順と逆になる。
      // 回が重ならない前提は、`findLatestOfFlow` と同じである(`sqlite-run-requirements-repository.ts`)。
      return db
        .select({ redo: requirementsRedos, attempt: runs.attempt })
        .from(requirementsRedos)
        .innerJoin(runs, eq(runs.id, requirementsRedos.runId))
        .where(eq(runs.continuesRunId, ownerRunId))
        .orderBy(asc(runs.attempt), asc(requirementsRedos.runId))
        .all()
        .map(({ redo, attempt }) => ({ ...toRedo(redo), attempt }));
    },

    countInFlow(ownerRunId) {
      // 集計は、必ず1行を返す。`.get()` の戻りは、型の上では行がないことを含むので、行を読んで足し上げる(`sqlite-input-request-repository.ts` の `countOf` と同じ)。
      const rows = db
        .select({ n: count() })
        .from(requirementsRedos)
        .innerJoin(runs, eq(runs.id, requirementsRedos.runId))
        .where(eq(runs.continuesRunId, ownerRunId))
        .all();
      return rows.reduce((total, row) => total + row.n, 0);
    },
  };
}
