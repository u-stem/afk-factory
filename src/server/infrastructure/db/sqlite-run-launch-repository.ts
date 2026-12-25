import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  type SQL,
  sql,
} from "drizzle-orm";
import { z } from "zod";

import type {
  RunLaunchRepository,
  UntotaledLaunch,
} from "@/server/application/ports/run-launch-repository";
import type { CallTotal } from "@/server/domain/run-cost";
import { isLaunchToolSet, type RunLaunch } from "@/server/domain/run-launch";
import { isLaunchLabel } from "@/server/domain/work-log";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runLaunches, runs } from "@/server/infrastructure/db/schema";

/**
 * 呼んだモデルの JSON(`run_launches.used_models`)を読み戻す。
 *
 * @param text 列の値。
 * @returns モデルの名前。NULL か、文字の配列でなければ、分からないものとして null。
 */
export function storedUsedModelsOf(
  text: string | null,
): readonly string[] | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isStringArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

const countSchema = z.int().nonnegative();

const callTotalsSchema = z.array(
  z.object({
    model: z.string().nullable(),
    effort: z.string().nullable(),
    requests: countSchema,
    failures: countSchema,
    costMicros: countSchema.nullable(),
  }),
);

// 集計の JSON(`run_launches.call_totals`)を読み戻す。NULL か、形が違えば、集計がないものとして null。
// 読むための内訳なので、壊れていても投げない。投げると、実行の一覧が読めなくなる。
function storedCallTotalsOf(text: string | null): readonly CallTotal[] | null {
  if (text === null) return null;
  try {
    return callTotalsSchema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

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
    requestedModel: row.requestedModel,
    requestedEffort: row.requestedEffort,
    model: row.model,
    usedModels: storedUsedModelsOf(row.usedModels),
    callTotals: storedCallTotalsOf(row.callTotals),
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
  // 集計をまだ書いていない起動を、起動した順に読む。鍵のない起動は、記録と結べないので、外す。
  const untotaled = (where: SQL, limit: number): readonly UntotaledLaunch[] =>
    db
      .select({
        id: runLaunches.id,
        runId: runLaunches.runId,
        // 下の条件で NULL を外すので、値は必ずある。
        telemetryKey: sql<string>`${runLaunches.telemetryKey}`,
      })
      .from(runLaunches)
      .where(
        and(
          where,
          isNull(runLaunches.callTotals),
          isNotNull(runLaunches.telemetryKey),
        ),
      )
      .orderBy(asc(runLaunches.id))
      .limit(limit)
      .all();
  return {
    add(launch, session) {
      const row = db
        .insert(runLaunches)
        .values({
          runId: launch.runId,
          label: launch.label,
          claudeCodeVersion: launch.claudeCodeVersion,
          initializedAt: launch.initializedAt,
          telemetryKey: launch.telemetryKey,
          requestedModel: launch.requestedModel,
          requestedEffort: launch.requestedEffort,
          model: launch.model,
          usedModels:
            launch.usedModels === null
              ? null
              : JSON.stringify(launch.usedModels),
          callTotals:
            launch.callTotals === null
              ? null
              : JSON.stringify(launch.callTotals),
          sessionId: session.sessionId,
          toolSet: session.toolSet,
        })
        .returning({ id: runLaunches.id })
        .get();
      return row.id;
    },

    recordUsedModels(id, usedModels) {
      db.update(runLaunches)
        .set({ usedModels: JSON.stringify(usedModels) })
        .where(eq(runLaunches.id, id))
        .run();
    },

    recordCallTotals(id, totals) {
      db.update(runLaunches)
        .set({ callTotals: JSON.stringify(totals) })
        .where(and(eq(runLaunches.id, id), isNull(runLaunches.callTotals)))
        .run();
    },

    // SQLite の LIMIT は、負の値で上限なしになる。
    listUntotaledOfRun: (runId) => untotaled(eq(runLaunches.runId, runId), -1),

    listUntotaled: ({ afterId, limit }) =>
      untotaled(gt(runLaunches.id, afterId), limit),

    listRecentTotalsWithoutEffort: (limit) =>
      db
        .select({ callTotals: runLaunches.callTotals })
        .from(runLaunches)
        .where(
          and(
            isNull(runLaunches.requestedEffort),
            isNotNull(runLaunches.callTotals),
          ),
        )
        .orderBy(desc(runLaunches.id))
        .limit(limit)
        .all()
        .flatMap(({ callTotals }) => {
          const totals = storedCallTotalsOf(callTotals);
          return totals === null ? [] : [totals];
        }),

    findLastOfSession(runId, sessionId) {
      const row = db
        .select({
          toolSet: runLaunches.toolSet,
          requestedModel: runLaunches.requestedModel,
        })
        .from(runLaunches)
        .where(
          and(
            eq(runLaunches.runId, runId),
            eq(runLaunches.sessionId, sessionId),
          ),
        )
        .orderBy(desc(runLaunches.id))
        .limit(1)
        .get();
      if (row === undefined || !isLaunchToolSet(row.toolSet)) return undefined;
      return { toolSet: row.toolSet, requestedModel: row.requestedModel };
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
