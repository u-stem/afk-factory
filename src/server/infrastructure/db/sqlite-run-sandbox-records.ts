import { asc, eq } from "drizzle-orm";

import type { Clock } from "@/server/application/ports/clock";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runSandboxes } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `RunSandboxRecords` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @param clock 準備を終えた時刻に使う時計。
 * @returns 作った VM の控えの保存先。
 */
export function createSqliteRunSandboxRecords(
  db: AppDatabase,
  clock: Clock,
): RunSandboxRecords {
  return {
    add(ownerId, { at, sharedBy }) {
      db.insert(runSandboxes)
        .values({ runId: ownerId, createdAt: at, sharedBy })
        .onConflictDoUpdate({
          target: runSandboxes.runId,
          set: { createdAt: at, sharedBy, preparedAt: null },
        })
        .run();
    },
    sharedByOf: (ownerId) =>
      db
        .select({ sharedBy: runSandboxes.sharedBy })
        .from(runSandboxes)
        .where(eq(runSandboxes.runId, ownerId))
        .get()?.sharedBy ?? null,
    markPrepared(ownerId) {
      db.update(runSandboxes)
        .set({ preparedAt: clock.now() })
        .where(eq(runSandboxes.runId, ownerId))
        .run();
    },
    isPrepared: (ownerId) =>
      db
        .select({ preparedAt: runSandboxes.preparedAt })
        .from(runSandboxes)
        .where(eq(runSandboxes.runId, ownerId))
        .get()?.preparedAt != null,
    list: () =>
      db
        .select({ runId: runSandboxes.runId })
        .from(runSandboxes)
        .orderBy(asc(runSandboxes.createdAt), asc(runSandboxes.runId))
        .all()
        .map((row) => row.runId),
    remove(ownerId) {
      db.delete(runSandboxes).where(eq(runSandboxes.runId, ownerId)).run();
    },
  };
}
