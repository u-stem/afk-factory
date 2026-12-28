import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { ATTRIBUTE_LABELS } from "@/shared/work-item-labels";

/**
 * まだ着手していないタスクかを答える。
 *
 * 右の欄の「実装の前に」と「開始日時」は、この間だけ出す。着手の後は、状況のタブの段階の並びと、回の日時が伝えるため。
 *
 * @param status タスクの状態。
 */
export function isBeforeStart(status: WorkItemStatus): boolean {
  return status === "todo" || status === "on_hold";
}

/**
 * 終わった日時の行の名前を決める。
 *
 * @param status 終わったタスクの状態。
 * @returns 中止なら「中止日時」、ほかは「完了日時」。
 */
export function finishedAtLabelOf(status: WorkItemStatus): string {
  return status === "canceled"
    ? ATTRIBUTE_LABELS.canceledAt
    : ATTRIBUTE_LABELS.doneAt;
}
