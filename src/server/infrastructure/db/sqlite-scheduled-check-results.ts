import { and, gt, inArray, isNull, lt, sql } from "drizzle-orm";

import { SCHEDULED_CHECK_RESULTS_KEPT } from "@/server/domain/scheduled-check-round";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  awayPeriods,
  scheduledCheckResults,
} from "@/server/infrastructure/db/schema";

// 結果を消すか、結びを外す書き込み。結果を書くのは、`ScheduledCheckRoundStore` の `settle` だけである。

/**
 * 定期の確認の結果のうち、登録ごとに残す件数を超えた、古いものを消す。すべての登録の分を消す。
 *
 * 続いている離席の開始以後の結果は、残す。離席の間の結果を、終えるときに、欠けずに数えられるようにするため。
 * 離席を終えるときは、終えた後に、同じトランザクションで呼ぶ。
 *
 * @param tx トランザクション。
 */
export function pruneResults(tx: Pick<AppDatabase, "select" | "delete">): void {
  const { id, repositoryId, name, finishedAt } = scheduledCheckResults;
  const away = tx
    .select({ startedAt: awayPeriods.startedAt })
    .from(awayPeriods)
    .where(isNull(awayPeriods.endedAt))
    .get();
  const ranked = tx
    .select({
      id,
      rank: sql<number>`row_number() OVER (PARTITION BY ${repositoryId}, ${name} ORDER BY ${id} DESC)`.as(
        "rank",
      ),
    })
    .from(scheduledCheckResults)
    .as("ranked");
  const old = tx
    .select({ id: ranked.id })
    .from(ranked)
    .where(gt(ranked.rank, SCHEDULED_CHECK_RESULTS_KEPT));
  tx.delete(scheduledCheckResults)
    .where(
      and(
        inArray(id, old),
        away === undefined ? undefined : lt(finishedAt, away.startedAt),
      ),
    )
    .run();
}

/**
 * リポジトリの行を消す前に、その行の定期の確認の結果を消す。
 *
 * @param tx トランザクション。
 * @param repositoryIds 消すリポジトリの行の ID。
 */
export function removeResultsOfRepositories(
  tx: Pick<AppDatabase, "delete">,
  repositoryIds: readonly string[],
): void {
  tx.delete(scheduledCheckResults)
    .where(inArray(scheduledCheckResults.repositoryId, [...repositoryIds]))
    .run();
}

/**
 * 作業項目を完全に消す前に、定期の確認の結果から、項目への結びを外す。結果の行は残す。
 *
 * @param tx トランザクション。
 * @param itemIds 消す作業項目の ID。
 */
export function unlinkResultsOfItems(
  tx: Pick<AppDatabase, "update">,
  itemIds: readonly string[],
): void {
  tx.update(scheduledCheckResults)
    .set({ workItemId: null })
    .where(inArray(scheduledCheckResults.workItemId, [...itemIds]))
    .run();
}
