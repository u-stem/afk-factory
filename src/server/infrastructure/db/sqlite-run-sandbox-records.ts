import { asc, eq } from "drizzle-orm";

import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runSandboxes } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `RunSandboxRecords` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 作った VM の控えの保存先。
 */
export function createSqliteRunSandboxRecords(
  db: AppDatabase,
): RunSandboxRecords {
  return {
    add(ownerId, at) {
      db.insert(runSandboxes)
        .values({ runId: ownerId, createdAt: at })
        .onConflictDoNothing()
        .run();
    },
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
