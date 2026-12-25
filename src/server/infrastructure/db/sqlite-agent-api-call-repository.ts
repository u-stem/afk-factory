import { and, asc, count, eq, type SQL } from "drizzle-orm";

import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import {
  AGENT_TELEMETRY_ROWS_PER_LAUNCH,
  type AgentApiCall,
  isAgentApiCallKind,
  isAgentErrorType,
} from "@/server/domain/agent-telemetry";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runApiCalls } from "@/server/infrastructure/db/schema";

// 行を記録に戻す。CHECK を付けないので、読み戻すときに、決めた値かを確かめる(`docs/development/database.md`)。違えば null。
function toCall(row: typeof runApiCalls.$inferSelect): AgentApiCall | null {
  if (!isAgentApiCallKind(row.kind)) return null;
  if (row.errorType !== null && !isAgentErrorType(row.errorType)) return null;
  return {
    kind: row.kind,
    sequence: row.sequence,
    occurredAt: row.occurredAt.getTime(),
    model: row.model,
    querySource: row.querySource,
    effort: row.effort,
    agentId: row.agentId,
    costUsdMicros: row.costUsdMicros,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheCreationTokens: row.cacheCreationTokens,
    contextWindowSize: row.contextWindowSize,
    durationMs: row.durationMs,
    statusCode: row.statusCode,
    errorType: row.errorType,
  };
}

/**
 * SQLite に保存する `AgentApiCallRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns エージェントがモデルを呼んだ記録の保存先。
 */
export function createSqliteAgentApiCallRepository(
  db: AppDatabase,
): AgentApiCallRepository {
  // 条件に合う記録を、起動の鍵と一緒に、通し番号の順に読む。
  const callsWhere = (where: SQL | undefined) =>
    db
      .select()
      .from(runApiCalls)
      .where(where)
      .orderBy(asc(runApiCalls.sequence), asc(runApiCalls.id))
      .all()
      .flatMap((row) => {
        const call = toCall(row);
        return call === null ? [] : [{ launchKey: row.launchKey, call }];
      });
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
    listByRun(runId) {
      const byLaunch = new Map<string, AgentApiCall[]>();
      for (const { launchKey, call } of callsWhere(
        eq(runApiCalls.runId, runId),
      )) {
        const calls = byLaunch.get(launchKey);
        if (calls === undefined) byLaunch.set(launchKey, [call]);
        else calls.push(call);
      }
      return byLaunch;
    },
    listByLaunch: (runId, launchKey) =>
      callsWhere(
        and(eq(runApiCalls.runId, runId), eq(runApiCalls.launchKey, launchKey)),
      ).map(({ call }) => call),
  };
}
