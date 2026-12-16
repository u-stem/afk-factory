import { asc, eq } from "drizzle-orm";

import type { RunLaunchRepository } from "@/server/application/ports/run-launch-repository";
import type { RunLaunch } from "@/server/domain/run-launch";
import { isLaunchLabel } from "@/server/domain/work-log";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runLaunches, runs } from "@/server/infrastructure/db/schema";

function toLaunch(row: typeof runLaunches.$inferSelect): RunLaunch {
  const { label } = row;
  if (!isLaunchLabel(label)) {
    throw new Error(`unknown label of an agent launch: ${label}`);
  }
  return {
    runId: row.runId,
    label,
    claudeCodeVersion: row.claudeCodeVersion,
    initializedAt: row.initializedAt,
    telemetryKey: row.telemetryKey,
  };
}

/**
 * SQLite に保存する `RunLaunchRepository` を作る。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 実行ごとの、エージェントの起動の記録の保存先。
 */
export function createSqliteRunLaunchRepository(
  db: AppDatabase,
): RunLaunchRepository {
  return {
    add(launch) {
      db.insert(runLaunches)
        .values({
          runId: launch.runId,
          label: launch.label,
          claudeCodeVersion: launch.claudeCodeVersion,
          initializedAt: launch.initializedAt,
          telemetryKey: launch.telemetryKey,
        })
        .run();
    },

    listByWorkItem(workItemId) {
      const grouped = new Map<string, RunLaunch[]>();
      const rows = db
        .select({ launch: runLaunches })
        .from(runLaunches)
        .innerJoin(runs, eq(runs.id, runLaunches.runId))
        .where(eq(runs.workItemId, workItemId))
        .orderBy(asc(runLaunches.id))
        .all();
      for (const { launch } of rows) {
        const listed = grouped.get(launch.runId) ?? [];
        listed.push(toLaunch(launch));
        grouped.set(launch.runId, listed);
      }
      return grouped;
    },
  };
}
