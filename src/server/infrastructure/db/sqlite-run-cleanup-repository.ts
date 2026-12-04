import { asc, eq, lte, sql } from "drizzle-orm";

import type {
  RunCleanup,
  RunCleanupRepository,
} from "@/server/application/ports/run-cleanup-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runCleanups } from "@/server/infrastructure/db/schema";

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

type CleanupRow = typeof runCleanups.$inferSelect;

function toCleanup(row: CleanupRow): RunCleanup {
  return {
    runId: row.runId,
    repository: row.repository,
    branch: row.branch,
    removeRunFolder: row.removeRunFolder,
    dueAtMs: row.dueAt.getTime(),
  };
}

/**
 * 片付けの予定を足す。同じ実行の予定があれば、1つにまとめる。
 *
 * まとめるときは、どちらかがフォルダごと消すなら消し、時刻は早いほうにする。
 * 作業項目の状態や完全な削除と同じトランザクションで足せるよう、接続かトランザクションを受け取る。
 *
 * @param db 接続か、トランザクション。
 * @param cleanup 足す予定。
 */
export function scheduleCleanupIn(
  db: AppDatabase | Transaction,
  cleanup: RunCleanup,
): void {
  db.insert(runCleanups)
    .values({
      runId: cleanup.runId,
      repository: cleanup.repository,
      branch: cleanup.branch,
      removeRunFolder: cleanup.removeRunFolder,
      dueAt: new Date(cleanup.dueAtMs),
    })
    .onConflictDoUpdate({
      target: runCleanups.runId,
      set: {
        removeRunFolder: sql`max(${runCleanups.removeRunFolder}, excluded.remove_run_folder)`,
        dueAt: sql`min(${runCleanups.dueAt}, excluded.due_at)`,
      },
    })
    .run();
}

/**
 * SQLite に保存する `RunCleanupRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 片付けの予定の保存先。
 */
export function createSqliteRunCleanupRepository(
  db: AppDatabase,
): RunCleanupRepository {
  return {
    schedule: (cleanup) => scheduleCleanupIn(db, cleanup),

    listDue(nowMs) {
      return db
        .select()
        .from(runCleanups)
        .where(lte(runCleanups.dueAt, new Date(nowMs)))
        .orderBy(asc(runCleanups.dueAt), asc(runCleanups.runId))
        .all()
        .map(toCleanup);
    },

    take(runId) {
      // 取り出しと削除を1つの文で行い、中止を元に戻す操作と、同じ予定を取り合わないようにする。
      const [row] = db
        .delete(runCleanups)
        .where(eq(runCleanups.runId, runId))
        .returning()
        .all();
      return row === undefined ? undefined : toCleanup(row);
    },

    remove(runId) {
      db.delete(runCleanups).where(eq(runCleanups.runId, runId)).run();
    },
  };
}
