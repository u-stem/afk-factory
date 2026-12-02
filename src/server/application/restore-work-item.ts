import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type RestoreWorkItemResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type RestoreWorkItem = (id: string) => RestoreWorkItemResult;

/**
 * 作業項目の削除の印を外すユースケースを作る。
 *
 * 印のない項目でも成功にする。「元に戻す」を2度押しても、失敗を出さないため。
 *
 * @param deps 保存先。
 * @returns 外したら成功を、項目がないか完全に消してあれば `not_found` を返す関数。
 */
export function createRestoreWorkItem(deps: {
  readonly repository: WorkItemRepository;
}): RestoreWorkItem {
  return (id) =>
    deps.repository.restore(id)
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
