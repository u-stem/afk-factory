import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";

import type {
  AwayPeriod,
  AwayPeriodRepository,
  EndedAwayPeriod,
} from "@/server/application/ports/away-period-repository";
import type { SettingChangeEntry } from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { awayPeriods, runs } from "@/server/infrastructure/db/schema";
import {
  latestAutoRunChangeIdIn,
  maxStatusChangeIdIn,
} from "@/server/infrastructure/db/sqlite-away-history";
import { updateFactorySettingsIn } from "@/server/infrastructure/db/sqlite-factory-settings-repository";

const turnsAtStartSchema = z.array(z.string());

const costsAtStartSchema = z.record(z.string(), z.number());

const turnsSchema = z.array(
  z.object({ workItemId: z.string(), at: z.number().nullable() }),
);

type Row = typeof awayPeriods.$inferSelect;

// JSON の列を読み戻す。読めなければ、行の ID と列の名前を付けて投げる。
function parseColumn<Output>(
  schema: z.ZodType<Output>,
  text: string,
  row: Row,
  column: string,
): Output {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
  } catch {
    // JSON でない値は、決めた形でない値と同じに扱う。
  }
  throw new Error(`Invalid away period row ${row.id}: ${column} invalid_value`);
}

// 始めの列を読み戻す。
function decodeStart(row: Row): AwayPeriod {
  return {
    id: row.id,
    startedAt: row.startedAt,
    startTag: row.startTag,
    startCommit: row.startCommit,
    firstChangeId: row.firstChangeId,
    autoRunChangeId: row.autoRunChangeId,
    turnsAtStart: parseColumn(
      turnsAtStartSchema,
      row.turnsAtStart,
      row,
      "turnsAtStart",
    ),
    costsAtStart: new Map(
      Object.entries(
        parseColumn(costsAtStartSchema, row.costsAtStart, row, "costsAtStart"),
      ),
    ),
  };
}

// 終えた行を読み戻す。終わりの列は、終えた行だけが、すべて持つ。
function decodeEnded(row: Row): EndedAwayPeriod {
  const { endedAt, lastChangeId, turns, workMs, costUsd, limitedMs } = row;
  if (
    endedAt === null ||
    lastChangeId === null ||
    turns === null ||
    workMs === null ||
    costUsd === null ||
    limitedMs === null
  ) {
    throw new Error(`Invalid away period row ${row.id}: end invalid_value`);
  }
  return {
    ...decodeStart(row),
    end: {
      endedAt,
      lastChangeId,
      endTag: row.endTag,
      endCommit: row.endCommit,
      turns: parseColumn(turnsSchema, turns, row, "turns").map((turn) => ({
        workItemId: turn.workItemId,
        at: turn.at === null ? null : new Date(turn.at),
      })),
      workMs,
      costUsd,
      limitedMs,
    },
  };
}

/**
 * SQLite に保存する `AwayPeriodRepository` を作る。
 *
 * 開始と終了は、自動進行の入切と同じ IMMEDIATE のトランザクションで書く。
 * 開いた離席が、たかだか1つであることは、部分一意索引(`away_periods_open_unique`)が守る。
 *
 * @param db `openDatabase` で開いた接続。
 * @param options `entry` は、自動進行の入切を、設定の履歴に書くときの入口。
 * @returns 離席の記録の保存先。
 */
export function createSqliteAwayPeriodRepository(
  db: AppDatabase,
  options: { readonly entry: SettingChangeEntry },
): AwayPeriodRepository {
  const { entry } = options;

  function findOpenIn(
    source: Pick<AppDatabase, "select">,
  ): AwayPeriod | undefined {
    const row = source
      .select()
      .from(awayPeriods)
      .where(isNull(awayPeriods.endedAt))
      .get();
    return row === undefined ? undefined : decodeStart(row);
  }

  return {
    findOpen: () => findOpenIn(db),

    findEndedById(id) {
      const row = db
        .select()
        .from(awayPeriods)
        .where(and(eq(awayPeriods.id, id), isNotNull(awayPeriods.endedAt)))
        .get();
      return row === undefined ? undefined : decodeEnded(row);
    },

    findLastEnded() {
      const row = db
        .select()
        .from(awayPeriods)
        .where(isNotNull(awayPeriods.endedAt))
        .orderBy(desc(awayPeriods.endedAt), desc(awayPeriods.id))
        .limit(1)
        .get();
      return row === undefined ? undefined : decodeEnded(row);
    },

    start(input) {
      return db.transaction(
        (tx) => {
          const open = findOpenIn(tx);
          if (open !== undefined) {
            return { period: open, started: false, turnedOnAutoRun: false };
          }
          // 切れているときだけ、値が変わるので、履歴の行ができる。入っていれば、行はできない。
          const autoRunChangeId =
            updateFactorySettingsIn(
              tx,
              { autoRun: true },
              entry,
              input.at,
            ).changeIds.get("autoRun") ?? null;
          const firstChangeId = maxStatusChangeIdIn(tx);
          const unfinished = tx
            .select({ id: runs.id, costUsd: runs.costUsd })
            .from(runs)
            .where(isNull(runs.finishedAt))
            .all();
          tx.insert(awayPeriods)
            .values({
              id: input.id,
              startedAt: input.at,
              startTag: input.tag,
              startCommit: input.commit,
              firstChangeId,
              autoRunChangeId,
              turnsAtStart: JSON.stringify(input.turnsAtStart),
              costsAtStart: JSON.stringify(
                Object.fromEntries(
                  unfinished.map((run) => [run.id, run.costUsd]),
                ),
              ),
            })
            .run();
          return {
            period: {
              id: input.id,
              startedAt: input.at,
              startTag: input.tag,
              startCommit: input.commit,
              firstChangeId,
              autoRunChangeId,
              turnsAtStart: [...input.turnsAtStart],
              costsAtStart: new Map(
                unfinished.map((run) => [run.id, run.costUsd] as const),
              ),
            },
            started: true,
            turnedOnAutoRun: autoRunChangeId !== null,
          };
        },
        { behavior: "immediate" },
      );
    },

    end(input) {
      return db.transaction(
        (tx) => {
          const open = findOpenIn(tx);
          if (open === undefined || open.id !== input.id) return undefined;
          // 離席が入れた自動進行の行が、最新のときだけ、切に戻す。
          // 人が切ったか、切って入れ直したときは、行が増えているので、人の操作を優先して触らない。
          const turnOffAutoRun =
            open.autoRunChangeId !== null &&
            latestAutoRunChangeIdIn(tx) === open.autoRunChangeId;
          if (turnOffAutoRun) {
            updateFactorySettingsIn(
              tx,
              { autoRun: false },
              entry,
              input.endedAt,
            );
          }
          tx.update(awayPeriods)
            .set({
              endedAt: input.endedAt,
              lastChangeId: input.lastChangeId,
              endTag: input.endTag,
              endCommit: input.endCommit,
              turns: JSON.stringify(
                input.turns.map((turn) => ({
                  workItemId: turn.workItemId,
                  at: turn.at === null ? null : turn.at.getTime(),
                })),
              ),
              workMs: input.workMs,
              costUsd: input.costUsd,
              limitedMs: input.limitedMs,
            })
            .where(
              and(eq(awayPeriods.id, input.id), isNull(awayPeriods.endedAt)),
            )
            .run();
          return {
            period: {
              ...open,
              end: {
                endedAt: input.endedAt,
                lastChangeId: input.lastChangeId,
                endTag: input.endTag,
                endCommit: input.endCommit,
                turns: input.turns,
                workMs: input.workMs,
                costUsd: input.costUsd,
                limitedMs: input.limitedMs,
              },
            },
            turnedOffAutoRun: turnOffAutoRun,
          };
        },
        { behavior: "immediate" },
      );
    },
  };
}
