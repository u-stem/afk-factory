import { and, asc, eq, lte, or, sql } from "drizzle-orm";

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
    ...(row.afterCancel ? { afterCancel: true } : {}),
  };
}

/**
 * 片付けの予定を足す。同じ実行の予定があれば、1つにまとめる。
 *
 * まとめるときは、どちらかがフォルダごと消すなら消し、時刻は早いほうにする。中止のために残すのは、どちらも中止の予定のときだけにする。
 * タスクの状態や完全な削除と同じトランザクションで足せるよう、接続かトランザクションを受け取る。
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
      afterCancel: cleanup.afterCancel === true,
    })
    .onConflictDoUpdate({
      target: runCleanups.runId,
      set: {
        removeRunFolder: sql`max(${runCleanups.removeRunFolder}, excluded.remove_run_folder)`,
        dueAt: sql`min(${runCleanups.dueAt}, excluded.due_at)`,
        afterCancel: sql`min(${runCleanups.afterCancel}, excluded.after_cancel)`,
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

    listDue(nowMs, canceledBeforeMs) {
      return db
        .select()
        .from(runCleanups)
        .where(
          or(
            and(
              eq(runCleanups.afterCancel, false),
              lte(runCleanups.dueAt, new Date(nowMs)),
            ),
            and(
              eq(runCleanups.afterCancel, true),
              lte(runCleanups.dueAt, new Date(canceledBeforeMs)),
            ),
          ),
        )
        .orderBy(asc(runCleanups.dueAt), asc(runCleanups.runId))
        .all()
        .map(toCleanup);
    },

    listCanceledAt() {
      return db
        .select({ at: runCleanups.dueAt })
        .from(runCleanups)
        .where(eq(runCleanups.afterCancel, true))
        .orderBy(asc(runCleanups.dueAt))
        .all()
        .map(({ at }) => at);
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
  };
}
