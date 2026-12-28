import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type MoveWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "anchor_not_found" };

export type MoveWorkItem = (
  id: string,
  afterId: string | null,
) => MoveWorkItemResult;

/**
 * タスクを並べ替えるユースケースを作る。
 *
 * @param deps 保存先。
 * @returns 動かしたら成功を、動かすタスクがなければ `not_found` を、直前に置くタスクがなければ `anchor_not_found` を返す関数。
 */
export function createMoveWorkItem(deps: {
  readonly repository: WorkItemRepository;
}): MoveWorkItem {
  return (id, afterId) => {
    const result = deps.repository.move(id, afterId);
    return result === "moved" ? { ok: true } : { ok: false, reason: result };
  };
}
