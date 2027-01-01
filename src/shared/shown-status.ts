import type { WorkItemStatus } from "@/shared/api-types";
import { isDecisionPauseReason } from "@/shared/run-failure-text";

/**
 * タスクの状態を、画面と CLI に出す状態にする。表示名とアイコンは、この答えで引く。
 *
 * 人の判断を待つ一時停止は、確認待ちとして出す。タスクの記録は一時停止でも、止めたのは人ではなく、人が確かめると進むため。
 * 承認した後も、続きが始まるまでは確認待ちのままにする。答えた後の入力待ちと、同じである。
 * 絞り込みも、同じ答えで決める(サーバーの `sqlite-work-filter.ts`)。
 *
 * @param status タスクの状態。
 * @param run 今の実行。一時停止の理由だけを読む。なければ null か undefined。
 */
export function shownStatusOf(
  status: WorkItemStatus,
  run: { readonly pauseReason: string | null } | null | undefined,
): WorkItemStatus {
  return status === "paused" && isDecisionPauseReason(run?.pauseReason ?? null)
    ? "in_review"
    : status;
}
