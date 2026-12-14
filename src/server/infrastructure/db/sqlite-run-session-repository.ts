import { asc, eq } from "drizzle-orm";

import type {
  RunSession,
  RunSessionRepository,
} from "@/server/application/ports/run-session-repository";
import { isSecondarySessionRole } from "@/server/domain/run-session";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runs, runSessions } from "@/server/infrastructure/db/schema";

function toSession(row: typeof runSessions.$inferSelect): RunSession {
  const { role } = row;
  if (!isSecondarySessionRole(role)) {
    throw new Error(`unknown role of an agent session: ${role}`);
  }
  return { ...row, role };
}

// drizzle の bun:sqlite のトランザクションの引数の型。
type Transaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

function upsert(db: AppDatabase | Transaction, session: RunSession): void {
  db.insert(runSessions)
    .values(session)
    .onConflictDoUpdate({
      target: [runSessions.runId, runSessions.role],
      set: {
        sessionId: session.sessionId,
        costUsd: session.costUsd,
        settledCostUsd: session.settledCostUsd,
        activeMs: session.activeMs,
      },
    })
    .run();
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

    save: (session) => upsert(db, session),

    saveWithRunTotals(session, totals) {
      // 実行の行と、セッションの行を、同じトランザクションで書く。同期で書く(drizzle の bun:sqlite は、async を待たずにコミットする)。
      db.transaction((tx) => {
        tx.update(runs)
          .set({ costUsd: totals.costUsd, activeMs: totals.activeMs })
          .where(eq(runs.id, session.runId))
          .run();
        upsert(tx, session);
      });
    },
  };
}
