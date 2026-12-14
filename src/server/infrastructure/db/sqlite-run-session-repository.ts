import { asc, eq } from "drizzle-orm";

import type {
  RunSession,
  RunSessionRepository,
} from "@/server/application/ports/run-session-repository";
import { isSecondarySessionRole } from "@/server/domain/run-session";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runSessions } from "@/server/infrastructure/db/schema";

function toSession(row: typeof runSessions.$inferSelect): RunSession {
  const { role } = row;
  if (!isSecondarySessionRole(role)) {
    throw new Error(`unknown role of an agent session: ${role}`);
  }
  return { ...row, role };
}

/**
 * SQLite に保存する `RunSessionRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 実行ごとの、役割を持つセッションの保存先。
 */
export function createSqliteRunSessionRepository(
  db: AppDatabase,
): RunSessionRepository {
  return {
    list(runId) {
      return db
        .select()
        .from(runSessions)
        .where(eq(runSessions.runId, runId))
        .orderBy(asc(runSessions.role))
        .all()
        .map(toSession);
    },

    save(session) {
      db.insert(runSessions)
        .values(session)
        .onConflictDoUpdate({
          target: [runSessions.runId, runSessions.role],
          set: {
            sessionId: session.sessionId,
            costUsd: session.costUsd,
            activeMs: session.activeMs,
          },
        })
        .run();
    },
  };
}
