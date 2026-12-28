import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** タスクの画像を1枚外す。 */
export type RemoveWorkItemImage = (
  workItemId: string,
  imageId: string,
) =>
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

/**
 * タスクの画像を1枚外すユースケースを作る。
 *
 * 秘密の値が写った画像を、タスクごと消さずに除けるように、どの状態のタスクでも受ける。ごみ箱のタスクは、ないものとして扱う。外した画像は戻せない。
 *
 * @param deps タスクと画像の保存先。
 * @returns 外したら成功を、タスクがないか削除してあるか、そのタスクの画像でなければ `not_found` を返す関数。
 */
export function createRemoveWorkItemImage(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly images: Pick<WorkItemImageRepository, "remove">;
}): RemoveWorkItemImage {
  return (workItemId, imageId) =>
    deps.workItems.findById(workItemId) !== undefined &&
    deps.images.remove(workItemId, imageId)
      ? { ok: true }
      : { ok: false, reason: "not_found" };
}
