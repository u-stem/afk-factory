import { and, desc, eq, gt, isNotNull, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";

import type {
  AwayPeriod,
  AwayPeriodRepository,
  EndedAwayPeriod,
} from "@/server/application/ports/away-period-repository";
import {
  SCHEDULED_CHECK_OUTCOMES,
  type ScheduledCheckCount,
} from "@/server/domain/scheduled-check-round";
import type { SettingChangeEntry } from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { awayPeriods, runs } from "@/server/infrastructure/db/schema";
import {
  latestAutoRunChangeIdIn,
  maxStatusChangeIdIn,
} from "@/server/infrastructure/db/sqlite-away-history";
import { updateFactorySettingsIn } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { pruneResults } from "@/server/infrastructure/db/sqlite-scheduled-check-results";

const turnsAtStartSchema = z.array(z.string());

const costsAtStartSchema = z.record(z.string(), z.number());

const turnsSchema = z.array(
  z.object({ workItemId: z.string(), at: z.number().nullable() }),
);

const scheduledChecksSchema = z.array(
  z.object({
    outcome: z.enum(SCHEDULED_CHECK_OUTCOMES),
    count: z.int().positive(),
  }),
);

type Row = typeof awayPeriods.$inferSelect;

// JSON の列を読み戻す。JSON でないか、決めた形でなければ undefined。
function parseColumn<Output>(
  schema: z.ZodType<Output>,
  text: string,
): Output | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    // JSON でない値は、決めた形でない値と同じに扱う。
    return undefined;
  }
}

type Report = (message: string) => void;

// なくても離席を扱える JSON の列を読み戻す。読めなければ、既定の値を使い、行の ID と列の名前だけを記録する。
// 始めの列が壊れても、離席を続けて、終えられるようにするため。壊れた列は、番だったタスクと費用の差を失うだけである。
// 定期の確認の件数が壊れても、お知らせの1行を失うだけで、ほかの要約は返せる。
function readColumnOr<Output>(
  schema: z.ZodType<Output>,
  text: string,
  fallback: Output,
  where: {
    readonly row: Row;
    readonly column: string;
    readonly report: Report;
  },
): Output {
  const value = parseColumn(schema, text);
  if (value !== undefined) return value;
  where.report(
    `Invalid away period row ${where.row.id}: ${where.column} invalid_value`,
  );
  return fallback;
}

// 始めの列を読み戻す。
function decodeStart(row: Row, report: Report): AwayPeriod {
  return {
    id: row.id,
    startedAt: row.startedAt,
    startTag: row.startTag,
    startCommit: row.startCommit,
    firstChangeId: row.firstChangeId,
    autoRunChangeId: row.autoRunChangeId,
    turnsAtStart: readColumnOr(turnsAtStartSchema, row.turnsAtStart, [], {
      row,
      column: "turnsAtStart",
      report,
    }),
    costsAtStart: new Map(
      Object.entries(
        readColumnOr(
          costsAtStartSchema,
          row.costsAtStart,
          {},
          {
            row,
            column: "costsAtStart",
            report,
          },
        ),
      ),
    ),
  };
}

// 離席の間に流れた定期の確認の件数を読み戻す。NULL になる離席は、`schema.ts` の列のコメントにある。
function decodeScheduledChecks(
  row: Row,
  report: Report,
): readonly ScheduledCheckCount[] {
  return row.scheduledChecks === null
    ? []
    : readColumnOr(scheduledChecksSchema, row.scheduledChecks, [], {
        row,
        column: "scheduledChecks",
        report,
      });
}

// 終えた行を読み戻す。定期の確認の件数を除く終わりの列は、終えた行だけが、すべて持つ。
// 読めなければ、行の ID と列の名前だけを記録して、見つけなかったことにする。
// 終えた離席の要約が読めないために、続いている離席を始めることも終えることも、止めないため。
function decodeEnded(row: Row, report: Report): EndedAwayPeriod | undefined {
  const { endedAt, lastChangeId, turns, workMs, costUsd, limitedMs } = row;
  if (
    endedAt === null ||
    lastChangeId === null ||
    turns === null ||
    workMs === null ||
    costUsd === null ||
    limitedMs === null
  ) {
    report(`Invalid away period row ${row.id}: end invalid_value`);
    return undefined;
  }
  const turnList = parseColumn(turnsSchema, turns);
  if (turnList === undefined) {
    report(`Invalid away period row ${row.id}: turns invalid_value`);
    return undefined;
  }
  return {
    ...decodeStart(row, report),
    end: {
      endedAt,
      lastChangeId,
      endTag: row.endTag,
      endCommit: row.endCommit,
      turns: turnList.map((turn) => ({
        workItemId: turn.workItemId,
        at: turn.at === null ? null : new Date(turn.at),
      })),
      workMs,
      costUsd,
      limitedMs,
      scheduledChecks: decodeScheduledChecks(row, report),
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
  options: {
    readonly entry: SettingChangeEntry;
    /** 読めない列を飛ばしたときと、読めない行を見つけなかったことにしたときに呼ぶ。行の ID と列の名前だけの文を渡す。 */
    readonly onUnreadable: (message: string) => void;
  },
): AwayPeriodRepository {
  const { entry, onUnreadable } = options;

  function findOpenIn(
    source: Pick<AppDatabase, "select">,
  ): AwayPeriod | undefined {
    const row = source
      .select()
      .from(awayPeriods)
      .where(isNull(awayPeriods.endedAt))
      .get();
    return row === undefined ? undefined : decodeStart(row, onUnreadable);
  }

  return {
    findOpen: () => findOpenIn(db),

    findEndedById(id) {
      const row = db
        .select()
        .from(awayPeriods)
        .where(and(eq(awayPeriods.id, id), isNotNull(awayPeriods.endedAt)))
        .get();
      return row === undefined ? undefined : decodeEnded(row, onUnreadable);
    },

    findLastEnded() {
      const row = db
        .select()
        .from(awayPeriods)
        .where(
          and(
            isNotNull(awayPeriods.endedAt),
            // 状態の移りが1つ以上あるか、始めと終わりの版が違うか、定期の確認が流れた離席だけを数える。押し間違いの短い離席が、開き直せる要約を上書きしないため。
            // 版が分からない側(NULL)と、分かる側は、違うとみなす。
            or(
              gt(awayPeriods.lastChangeId, awayPeriods.firstChangeId),
              sql`${awayPeriods.startTag} IS NOT ${awayPeriods.endTag}`,
              isNotNull(awayPeriods.scheduledChecks),
            ),
          ),
        )
        .orderBy(desc(awayPeriods.endedAt), desc(awayPeriods.id))
        .limit(1)
        .get();
      return row === undefined ? undefined : decodeEnded(row, onUnreadable);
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
              scheduledChecks:
                input.scheduledChecks.length === 0
                  ? null
                  : JSON.stringify(input.scheduledChecks),
            })
            .where(
              and(eq(awayPeriods.id, input.id), isNull(awayPeriods.endedAt)),
            )
            .run();
          // 離席の間は消さずに残した、定期の確認の古い結果を消す。
          pruneResults(tx);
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
                scheduledChecks: input.scheduledChecks,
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
