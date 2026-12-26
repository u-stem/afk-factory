import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemImageContent } from "@/server/domain/work-item-image";

/** 作業項目の画像の中身を返す。画像がなければ undefined。 */
export type ReadWorkItemImage = (
  workItemId: string,
  imageId: string,
) => WorkItemImageContent | undefined;

/**
 * 作業項目の画像の中身を返すユースケースを作る。
 *
 * 作業項目がないか削除してある、画像がないかほかの作業項目のものである、のどれかなら、ないものとして扱う。
 *
 * @param deps 作業項目と画像の保存先。
 * @returns 作業項目と画像の ID を受け取り、形式と中身を返す関数。
 */
export function createReadWorkItemImage(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly images: Pick<WorkItemImageRepository, "find">;
}): ReadWorkItemImage {
  return (workItemId, imageId) =>
    deps.workItems.findById(workItemId) === undefined
      ? undefined
      : deps.images.find(workItemId, imageId);
}
