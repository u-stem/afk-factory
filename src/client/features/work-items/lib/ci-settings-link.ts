import type {
  StartBlocker,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";

/**
 * CI の印から移る、設定の画面のプロダクトを決める。
 *
 * 印の文を出す項目(待機中か一時停止)で、印が CI のもので、プロダクトが決まっているときだけ移れる。
 * CI の判断は、プロダクトの設定の画面のリポジトリの行でするため。
 * 状態の条件は、印の文を出す条件(`run-labels.ts` の `startBlockerText`)と揃える。
 *
 * @param item 作業項目の状態、着手できない理由、効いているプロダクトの ID(消したプロダクトなら null)。
 * @returns 移る先のプロダクトの ID。移れなければ null。
 */
export function ciSettingsProductId(item: {
  readonly status: WorkItemStatus;
  readonly startBlocker: StartBlocker | null;
  readonly productId: string | null;
}): string | null {
  if (item.status !== "todo" && item.status !== "paused") return null;
  return item.startBlocker === "ci_exposure" ? item.productId : null;
}
