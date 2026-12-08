import type { FailureKind } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

// 状態の遷移の表。キーが今の状態で、値が次に移れる状態。
// 表にない状態(done)は、どこへも移れない。
// 中止から一時停止と失敗へは、利用者の中止を元に戻すときだけ移る。中止の前の状態へ戻す。
// PR を閉じての中止は、状態の履歴の理由(`pr_closed`)で、利用者の中止(`cancel`)と見分けられる。
const TRANSITIONS: ReadonlyMap<
  WorkItemStatus,
  ReadonlySet<WorkItemStatus>
> = new Map([
  ["todo", new Set<WorkItemStatus>(["running", "on_hold"])],
  ["on_hold", new Set<WorkItemStatus>(["todo"])],
  [
    "running",
    new Set<WorkItemStatus>(["paused", "in_review", "failed", "canceled"]),
  ],
  ["paused", new Set<WorkItemStatus>(["running", "canceled"])],
  ["in_review", new Set<WorkItemStatus>(["done", "canceled"])],
  ["failed", new Set<WorkItemStatus>(["todo", "canceled"])],
  ["canceled", new Set<WorkItemStatus>(["todo", "paused", "failed"])],
]);

/** 状態を変えたのが、ファクトリーか人か。 */
export type StatusActor = "factory" | "human";

/**
 * 状態を移した理由。履歴の行に残す。
 *
 * 失敗へ移すときは、失敗の種類を理由にする。
 * `hold` と `release` と `pause` と `resume` と `cancel` と `undo_cancel` と `retry` は、人の操作。
 * `factory_stopped` は、ファクトリーが止まって途中になった実行を、起動時に一時停止にしたとき。
 * `usage_limit` は利用の上限で一時停止にしたとき、`usage_limit_reset` はその解除の時刻にファクトリーが再開したとき。
 * `ci_exposure` と `ci_files_changed` は、push の直前の確かめで一時停止にしたとき。
 * `push_approved` は、人が「承認して進める」を押したとき（状態は一時停止のまま変わらない）。
 * `ci_cleared` は、CI の印が外れたか進め方が変わって、ファクトリーが CI の一時停止を再開したとき。
 * `draft_approval` は、初期設定の実行が、設定の案の承認を待って一時停止にしたとき。
 * `draft_approved` は、人が設定の案を承認したとき（状態は一時停止のまま変わらない）。
 */
export type StatusChangeReason =
  | FailureKind
  | "start"
  | "pr_created"
  | "pr_merged"
  | "pr_closed"
  | "retry"
  | "hold"
  | "release"
  | "pause"
  | "resume"
  | "cancel"
  | "undo_cancel"
  | "factory_stopped"
  | "usage_limit"
  | "usage_limit_reset"
  | "ci_exposure"
  | "ci_files_changed"
  | "push_approved"
  | "ci_cleared"
  | "draft_approval"
  | "draft_approved";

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
