import { runImagesPath } from "@/server/application/run-paths";
import type {
  RunContext,
  RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import type {
  RunImage,
  RunImages,
} from "@/server/application/run-work-item-image-prompts";
import {
  runImageFileName,
  type WorkItemImageFailure,
} from "@/server/domain/work-item-image";

type ImageDeps = Pick<
  RunWorkItemDeps,
  "dirs" | "images" | "imageFiles" | "logError"
>;

/**
 * 実行のフォルダに書き出した画像を消す。消せなくても投げず、ログに残す。
 *
 * @param deps 画像のファイルと、ログ。
 * @param runId 画像を書き出した実行の ID。
 * @returns 消せたか。
 */
export async function clearRunImages(
  deps: Pick<ImageDeps, "dirs" | "imageFiles" | "logError">,
  runId: string,
): Promise<boolean> {
  try {
    await deps.imageFiles.clear(runImagesPath(deps.dirs, runId));
    return true;
  } catch (error) {
    deps.logError(`Failed to clear the images of run ${runId}:`, error);
    return false;
  }
}

/**
 * タスクと、設計で分けた親のタスクの画像を、実行のフォルダに書き出す。
 *
 * 流れを始めるたびに、前の残りを消してから書き直す。外した画像を、渡し続けないため。
 * 書けなくても、実行は止めない。書けなかった枚数を、渡せなかった画像に数える。
 * 中身は、1枚ずつ読む。すべてを、同時にメモリに載せないため。
 *
 * @param context 画像を渡す実行。`deps` は、画像と分割の保存先と、画像のファイルと、ログ。
 * @returns 書いた画像と、渡せなかった枚数。画像がなければ、どちらも空。
 */
export async function writeRunImages({
  deps,
  run,
  item,
  stop,
}: Pick<RunContext, "run" | "item" | "stop"> & {
  readonly deps: ImageDeps & Pick<RunWorkItemDeps, "splits">;
}): Promise<RunImages> {
  const cleared = await clearRunImages(deps, run.id);
  stop.check();
  const parentId = deps.splits.findParentOf(item.id);
  const owners = parentId === undefined ? [item.id] : [item.id, parentId];
  const entries = owners.flatMap((ownerId) =>
    deps.images.list(ownerId).map((image) => ({ ...image, ownerId })),
  );
  const files: RunImage[] = [];
  let unwritten = 0;
  for (const [index, { id, ownerId, mediaType }] of entries.entries()) {
    const number = index + 1;
    const path = `${runImagesPath(deps.dirs, run.id)}/${runImageFileName(number, mediaType)}`;
    try {
      if (!cleared) throw new Error("the old images could not be cleared");
      const image = deps.images.find(ownerId, id);
      // 並びを読んだ後に、人が外した。
      if (image === undefined) continue;
      await deps.imageFiles.write(path, image.data);
      files.push({
        number,
        path,
        sourceUrl: image.sourceUrl,
        fromParent: ownerId !== item.id,
      });
    } catch (error) {
      deps.logError(`Failed to write an image for run ${run.id}:`, error);
      unwritten += 1;
    }
    stop.check();
  }
  return {
    files,
    missing: [
      ...addedUp(owners.flatMap((id) => deps.images.listFailures(id))),
      ...(unwritten === 0
        ? []
        : [{ reason: "not_written" as const, count: unwritten }]),
    ],
  };
}

// タスクと親の枚数を、理由ごとに足す。
function addedUp(
  failures: readonly WorkItemImageFailure[],
): WorkItemImageFailure[] {
  return [...Map.groupBy(failures, ({ reason }) => reason).entries()].map(
    ([reason, group]) => ({
      reason,
      count: group.reduce((sum, { count }) => sum + count, 0),
    }),
  );
}
