import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 作業項目の画像を1枚外す。 */
export type RemoveWorkItemImage = (
  workItemId: string,
  imageId: string,
) =>
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

/**
 * 作業項目の画像を1枚外すユースケースを作る。
 *
 * 秘密の値が写った画像を、項目ごと消さずに除けるように、どの状態の項目でも受ける。ごみ箱の項目は、ないものとして扱う。外した画像は戻せない。
 *
 * @param deps 作業項目と画像の保存先。
 * @returns 外したら成功を、項目がないか削除してあるか、その項目の画像でなければ `not_found` を返す関数。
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
