import { count, eq } from "drizzle-orm";

import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import { AGENT_TELEMETRY_ROWS_PER_LAUNCH } from "@/server/domain/agent-telemetry";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runApiCalls } from "@/server/infrastructure/db/schema";

/**
 * SQLite に保存する `AgentApiCallRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns エージェントがモデルを呼んだ記録の保存先。
 */
export function createSqliteAgentApiCallRepository(
  db: AppDatabase,
): AgentApiCallRepository {
  return {
    addAll(runId, launchKey, records) {
      if (records.length === 0) return;
      // 数えるのと足すのを、同じトランザクションにする。同じ起動の足し込みが重なっても、上限を超えない。
      // 同期で書く(drizzle の bun:sqlite は、async を待たずにコミットする)。
      db.transaction((tx) => {
        // 数える文は、必ず1行を返す。`all` で受けて足すのは、行がない場合の分岐を持たないため。
        let stored = tx
          .select({ total: count() })
          .from(runApiCalls)
          .where(eq(runApiCalls.launchKey, launchKey))
          .all()
          .reduce((sum, row) => sum + row.total, 0);
        for (const record of records) {
          if (stored >= AGENT_TELEMETRY_ROWS_PER_LAUNCH) break;
          // 通し番号が重なる行は、先に足した方を残す。重なりは、上限の数には入れない。
          stored += tx
            .insert(runApiCalls)
            .values({
              runId,
              launchKey,
              ...record,
              occurredAt: new Date(record.occurredAt),
            })
            .onConflictDoNothing()
            .returning({ id: runApiCalls.id })
            .all().length;
        }
      });
    },
  };
}
