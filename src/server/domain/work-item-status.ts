import type { WorkItemStatus } from "@/server/domain/work-item";

// 状態の遷移の表。キーが今の状態で、値が次に移れる状態。
// 表にない状態(done)は、どこへも移れない。
// 中止から一時停止と失敗へは、利用者の中止を元に戻すときだけ移る。中止の前の状態へ戻す。
// PR を閉じての中止かどうかは、ユースケースが実行の結果で見分ける。
const TRANSITIONS: ReadonlyMap<
  WorkItemStatus,
  ReadonlySet<WorkItemStatus>
> = new Map([
  ["todo", new Set<WorkItemStatus>(["running"])],
  [
    "running",
    new Set<WorkItemStatus>(["paused", "in_review", "failed", "canceled"]),
  ],
  ["paused", new Set<WorkItemStatus>(["running", "canceled"])],
  ["in_review", new Set<WorkItemStatus>(["done", "canceled"])],
  ["failed", new Set<WorkItemStatus>(["todo", "canceled"])],
  ["canceled", new Set<WorkItemStatus>(["todo", "paused", "failed"])],
]);

/**
 * 作業項目の状態を、`from` から `to` へ移してよいかを答える。
 *
 * @param from 今の状態。
 * @param to 移したい状態。
 */
export function canTransition(
  from: WorkItemStatus,
  to: WorkItemStatus,
): boolean {
  return TRANSITIONS.get(from)?.has(to) ?? false;
}
