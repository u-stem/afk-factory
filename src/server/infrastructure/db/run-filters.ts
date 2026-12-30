import { and, gte, inArray, lt, notInArray, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import type { MetricsPeriod } from "@/server/domain/metrics";
import {
  flowOf,
  kindsOfFlow,
  WORK_ITEM_KINDS,
} from "@/server/domain/work-item";
import { workItems } from "@/server/infrastructure/db/schema";

// 数えるのは、実装の流れのタスクだけにする。初期設定のタスクは、設定のファイルを足す作業の費用と時間を、
// タスクの作業の数字に入れない。調査のタスクは、PR を作らず、コードを書く作業ではないので、
// 止まった実行と、やり直しの数に入れない。流れを足したときは、`flowOf` が、数えるかを決めさせる。
const IMPLEMENTATION_KINDS = WORK_ITEM_KINDS.filter(
  (kind) => flowOf(kind) === "implementation",
);

/** タスクが、実装の流れの種別であるかの条件。`work_items` を結んだ問い合わせで使う。 */
export const IMPLEMENTATION_ONLY = inArray(
  workItems.kind,
  IMPLEMENTATION_KINDS,
);

/** タスクが、レビューの流れの種別であるかの条件。`work_items` を結んだ問い合わせで使う。 */
export const REVIEW_ONLY = inArray(workItems.kind, kindsOfFlow("review"));

/** タスクが、初期設定の流れの種別でないかの条件。`work_items` を結んだ問い合わせで使う。 */
export const EXCEPT_SETUP = notInArray(workItems.kind, [
  ...kindsOfFlow("setup"),
]);

/**
 * 列の時刻が期間に入るかの条件。端のない側は条件にしない(`and` は undefined を除く)。
 *
 * @param column 時刻の列。
 * @param period 期間。始まりは含み、終わりは含まない。
 */
export function within(
  column: AnySQLiteColumn,
  period: MetricsPeriod,
): SQL | undefined {
  return and(
    period.since === null ? undefined : gte(column, period.since),
    period.until === null ? undefined : lt(column, period.until),
  );
}

/**
 * 期間の並びを、端から端まで覆う期間。並びを1回の問い合わせで読むときに、`within` に渡す。
 *
 * @param periods 古い順の期間。空なら、端のない期間になるので、呼ぶ側が先に除く。
 * @returns 最初の期間の始まりから、最後の期間の終わりまで。
 */
export function spanOf(periods: readonly MetricsPeriod[]): MetricsPeriod {
  return {
    since: periods.at(0)?.since ?? null,
    until: periods.at(-1)?.until ?? null,
  };
}

/**
 * 列の時刻が入る期間の番号の列。行を期間に分けるのは `rowsByPeriod` で、集計は、この列でまとめる。
 *
 * @param column 時刻の列。
 * @param periods 重ならない期間の並び。
 * @returns 並びの中の番号(0 から)。どの期間にも入らない行は null。
 */
export function periodIndexOf(
  column: AnySQLiteColumn,
  periods: readonly MetricsPeriod[],
) {
  const cases = periods.map(
    (period, index) =>
      sql`when ${within(column, period) ?? sql`true`} then ${index}`,
  );
  return sql<number | null>`case ${sql.join(cases, sql` `)} end`.as(
    "period_index",
  );
}

/**
 * `periodIndexOf` の列を持つ行を、期間に分ける。
 *
 * @param rows 読んだ行。順は、期間の中でも保つ。
 * @returns 期間の番号を受け取り、その期間の行を返す関数。
 */
export function rowsByPeriod<T extends { readonly periodIndex: number | null }>(
  rows: readonly T[],
): (index: number) => readonly T[] {
  const groups = Map.groupBy(rows, (row) => row.periodIndex);
  return (index) => groups.get(index) ?? [];
}
