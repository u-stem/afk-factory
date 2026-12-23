import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type HoldWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_holdable" };

export type HoldWorkItem = (id: string) => HoldWorkItemResult;

/**
 * 着手待ちの作業項目を、利用者の操作で保留にするユースケースを作る。
 *
 * 並び順は変えない。保留を解くと、元の位置の着手待ちに戻るため。
 * 保留の項目は、着手の対象にならない。
 *
 * @param deps 作業項目の保存先と時刻の ports。
 * @returns 保留にしたら成功を、項目がないか消してあれば `not_found` を、着手待ちでないか、書く前に状態が変わっていれば `not_holdable` を返す関数。
 */
export function createHoldWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly clock: Clock;
}): HoldWorkItem {
  return (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    if (item.status !== "todo") {
      return { ok: false, reason: "not_holdable" };
    }
    return deps.workItems.setStatus(id, "todo", "on_hold", {
      at: deps.clock.now(),
      actor: "human",
      reason: "hold",
      runId: null,
    })
      ? { ok: true }
      : { ok: false, reason: "not_holdable" };
  };
}
