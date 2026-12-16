import { and, gte, inArray, lt, notInArray, type SQL } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import type { MetricsPeriod } from "@/server/domain/metrics";
import {
  flowOf,
  kindsOfFlow,
  WORK_ITEM_KINDS,
} from "@/server/domain/work-item";
import { workItems } from "@/server/infrastructure/db/schema";

// 数えるのは、実装の流れの項目だけにする。初期設定の項目は、設定のファイルを足す作業の費用と時間を、
// 作業項目の作業の数字に入れない。調査の項目は、PR を作らず、コードを書く作業ではないので、
// 止まった実行と、やり直しの数に入れない。流れを足したときは、`flowOf` が、数えるかを決めさせる。
const IMPLEMENTATION_KINDS = WORK_ITEM_KINDS.filter(
  (kind) => flowOf(kind) === "implementation",
);

/** 作業項目が、実装の流れの種別であるかの条件。`work_items` を結んだ問い合わせで使う。 */
export const IMPLEMENTATION_ONLY = inArray(
  workItems.kind,
  IMPLEMENTATION_KINDS,
);

/** 作業項目が、レビューの流れの種別であるかの条件。`work_items` を結んだ問い合わせで使う。 */
export const REVIEW_ONLY = inArray(workItems.kind, kindsOfFlow("review"));

/** 作業項目が、初期設定の流れの種別でないかの条件。`work_items` を結んだ問い合わせで使う。 */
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
