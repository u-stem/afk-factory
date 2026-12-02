import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type DeleteWorkItemResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type DeleteWorkItem = (id: string) => DeleteWorkItemResult;

/**
 * 作業項目に削除の印を付けるユースケースを作る。
 *
 * 行は消さない。戻せるようにするため。完全に消すのは、掃除のユースケースである。
 *
 * @param deps 保存先と、時刻の ports。
 * @returns 印を付けたら成功を、項目がないか消してあれば `not_found` を返す関数。
 */
export function createDeleteWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly clock: Clock;
}): DeleteWorkItem {
  return (id) =>
    deps.repository.markDeleted(id, deps.clock.now())
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
