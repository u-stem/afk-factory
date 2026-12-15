import { asc, count, eq } from "drizzle-orm";

import type { DesignRedoRepository } from "@/server/application/ports/design-redo-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { designRedos, runs } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `DesignRedoRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 設計のやり直しの保存先。
 */
export function createSqliteDesignRedoRepository(
  db: AppDatabase,
): DesignRedoRepository {
  return {
    findByRun(runId) {
      return db
        .select()
        .from(designRedos)
        .where(eq(designRedos.runId, runId))
        .get();
    },

    listByWorkItem(workItemId) {
      const rows = db
        .select({ redo: designRedos })
        .from(designRedos)
        .innerJoin(runs, eq(runs.id, designRedos.runId))
        .where(eq(runs.workItemId, workItemId))
        .all();
      return new Map(rows.map(({ redo }) => [redo.runId, redo] as const));
    },

    listInFlow(ownerRunId) {
      return db
        .select({ redo: designRedos })
        .from(designRedos)
        .innerJoin(runs, eq(runs.id, designRedos.runId))
        .where(eq(runs.continuesRunId, ownerRunId))
        .orderBy(asc(designRedos.createdAt), asc(designRedos.runId))
        .all()
        .map(({ redo }) => redo);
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
