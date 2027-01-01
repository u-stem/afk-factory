import { asc, count, eq } from "drizzle-orm";

import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import { storedDecisionEntry } from "@/server/domain/decision-entry";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { designRedos, runs } from "@/server/infrastructure/db/schema";

// 保存した入口の値を、確かめて読む。
const toRedo = (row: typeof designRedos.$inferSelect) => ({
  ...row,
  entry: storedDecisionEntry(row.entry),
});

/**
 * SQLite に保存する `GateRedoRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 設計のやり直しの保存先。
 */
export function createSqliteDesignRedoRepository(
  db: AppDatabase,
): GateRedoRepository {
  return {
    findByRun(runId) {
      const row = db
        .select()
        .from(designRedos)
        .where(eq(designRedos.runId, runId))
        .get();
      return row === undefined ? undefined : toRedo(row);
    },

    listByWorkItem(workItemId) {
      const rows = db
        .select({ redo: designRedos })
        .from(designRedos)
        .innerJoin(runs, eq(runs.id, designRedos.runId))
        .where(eq(runs.workItemId, workItemId))
        .all();
      return new Map(
        rows.map(({ redo }) => [redo.runId, toRedo(redo)] as const),
      );
    },

    listInFlow(ownerRunId) {
      // 並びは、新しい実行の回(`runs.attempt`)で決める。頼んだ時刻で決めると、時計が戻ったときに、頼んだ順と逆になる。
      // 回が重ならない前提は、`findLatestOfFlow` と同じである(`sqlite-run-design-repository.ts`)。
      return db
        .select({ redo: designRedos, attempt: runs.attempt })
        .from(designRedos)
        .innerJoin(runs, eq(runs.id, designRedos.runId))
        .where(eq(runs.continuesRunId, ownerRunId))
        .orderBy(asc(runs.attempt), asc(designRedos.runId))
        .all()
        .map(({ redo, attempt }) => ({ ...toRedo(redo), attempt }));
    },

    countInFlow(ownerRunId) {
      // 集計は、必ず1行を返す。`.get()` の戻りは、型の上では行がないことを含むので、行を読んで足し上げる(`sqlite-input-request-repository.ts` の `countOf` と同じ)。
      const rows = db
        .select({ n: count() })
        .from(designRedos)
        .innerJoin(runs, eq(runs.id, designRedos.runId))
        .where(eq(runs.continuesRunId, ownerRunId))
        .all();
      return rows.reduce((total, row) => total + row.n, 0);
    },
  };
}
