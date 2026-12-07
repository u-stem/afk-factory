import type {
  PauseReason,
  StartBlocker,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";

/**
 * 印の文から移る、設定の画面のプロダクトを決める。
 *
 * 印の文を出す項目(待機中か一時停止)で、印が CI のもの(`ci_exposure`)か、設定の案の承認待ち(`config_awaiting_approval`)で、プロダクトが決まっているときだけ移れる。
 * 一時停止の理由が `ci_exposure` で、ほかの印がなく、「再開」を押していないときも移れる。印はメモリにだけあり、サーバーを起こし直すと消えるため。
 * 「再開」を押した後は、文が「再開を待っています」になるので、設定へは移らない。
 * CI の判断と設定の案の確認は、プロダクトの設定の画面のリポジトリの行でするため。
 * 状態の条件は、印の文を出す条件(`run-labels.ts` の `startBlockerText`)と揃える。
 *
 * @param item 作業項目の状態、着手できない理由、効いているプロダクトの ID(消したプロダクトなら null)、今の実行の一時停止の理由と「再開」を押したか。
 * @returns 移る先のプロダクトの ID。移れなければ null。
 */
export function settingsProductId(item: {
  readonly status: WorkItemStatus;
  readonly startBlocker: StartBlocker | null;
  readonly productId: string | null;
  readonly run: {
    readonly pauseReason: PauseReason | null;
    readonly resumeRequested: boolean;
  } | null;
}): string | null {
  if (item.status !== "todo" && item.status !== "paused") return null;
  const marked =
    item.startBlocker === "ci_exposure" ||
    item.startBlocker === "config_awaiting_approval" ||
    (item.startBlocker === null &&
      item.status === "paused" &&
      item.run?.pauseReason === "ci_exposure" &&
      !item.run.resumeRequested);
  return marked ? item.productId : null;
}
