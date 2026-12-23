import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type ReleaseWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_releasable" };

export type ReleaseWorkItem = (id: string) => ReleaseWorkItemResult;

/**
 * 保留の作業項目を、利用者の操作で着手待ちに戻すユースケースを作る。
 *
 * 並び順は変えない。保留にする前の位置の着手待ちに戻る。
 *
 * @param deps 作業項目の保存先と時刻の ports。
 * @returns 着手待ちに戻したら成功を、項目がないか消してあれば `not_found` を、保留でないか、書く前に状態が変わっていれば `not_releasable` を返す関数。
 */
export function createReleaseWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly clock: Clock;
}): ReleaseWorkItem {
  return (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    if (item.status !== "on_hold") {
      return { ok: false, reason: "not_releasable" };
    }
    return deps.workItems.setStatus(id, "on_hold", "todo", {
      at: deps.clock.now(),
      actor: "human",
      reason: "release",
      runId: null,
    })
      ? { ok: true }
      : { ok: false, reason: "not_releasable" };
  };
}
