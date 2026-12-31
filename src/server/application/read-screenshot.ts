import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunScreenshotsRepository } from "@/server/application/ports/run-screenshots-repository";
import type { ScreenshotFiles } from "@/server/application/ports/screenshot-files";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { screenshotsPath } from "@/server/application/run-paths";
import {
  screenshotFileName,
  type ScreenshotWidth,
} from "@/server/domain/screenshots";

/**
 * 実装した画面を撮った画像を1枚返す。画像がなければ undefined。
 *
 * `screen` は、記録の画面の並び順の番号で、1 から始まる。
 */
export type ReadScreenshot = (
  workItemId: string,
  runId: string,
  screen: number,
  width: ScreenshotWidth,
) => Promise<Uint8Array<ArrayBuffer> | undefined>;

/**
 * 実装した画面を撮った画像を返すユースケースを作る。
 *
 * 記録が「ある」とした画像だけを返す。途中の撮影が書いているファイルや、記録にないファイルを、返さないため。
 * 返すたびに、ファイルを確かめ直す(`readImage`)。リポジトリのコマンドが書いた、信頼しないデータであるため。
 * 次のときは、画像がないものとして扱う。
 *
 * - タスクがないか、削除してある
 * - 実行がないか、ほかのタスクのものである
 * - 終えた記録がないか、記録に、その画面のその幅の画像がない
 * - 画像のファイルが、使える画像ではない
 *
 * @param deps タスク、実行、撮影の記録の保存先と、画像のファイルを読む口。`dirs.runs` は、実行の場所を置くフォルダの絶対パス。
 * @returns 画像を返す関数。
 */
export function createReadScreenshot(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runScreenshots: Pick<RunScreenshotsRepository, "findByRun">;
  readonly screenshotFiles: Pick<ScreenshotFiles, "readImage">;
  readonly dirs: { readonly runs: string };
}): ReadScreenshot {
  return async (workItemId, runId, screen, width) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    if (deps.runs.findById(runId)?.workItemId !== workItemId) return undefined;
    const record = deps.runScreenshots.findByRun(runId);
    if (record?.state !== "finished") return undefined;
    if (record.screens?.[screen - 1]?.[width] !== true) return undefined;
    return deps.screenshotFiles.readImage(
      screenshotsPath(deps.dirs, runId),
      screenshotFileName(screen, width),
    );
  };
}
