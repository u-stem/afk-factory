import { reviewDesignOf } from "@/server/application/review-design";
import {
  type RunOutput,
  runOutputOf,
  screenshotsPath,
} from "@/server/application/run-paths";
import {
  leftOf,
  type RunContext,
} from "@/server/application/run-work-item-context";
import { retryRestoreAfterRecording } from "@/server/application/run-work-item-recording";
import {
  runScreenCommand,
  screenScriptPathOf,
  settleAfterScreenCommand,
  tidyWorktree,
} from "@/server/application/run-work-item-screen-command";
import { documentApproved } from "@/server/domain/gate-document";
import {
  type CapturedScreen,
  screenNamesOf,
  SCREENSHOT_LIMITS,
  screenshotFileName,
  screenshotFilesOf,
  type ScreenshotReason,
  type ScreenshotResult,
  screenshotResultOf,
  type ScreenshotWidth,
} from "@/server/domain/screenshots";
import { touchesUiCode } from "@/server/domain/ui-code";
import { flowOf } from "@/server/domain/work-item";

// 作業のフォルダを戻すときの、ログと失敗の詳細に書く句。
const AFTER_COMMAND = "the screenshot command";

type Plan = {
  readonly command: string;
  /** 並べて見る見本を持つ、設計を書いた実行の ID。 */
  readonly mockupRunId: string;
};

// この実行が流す撮影のコマンドと、並べる見本。撮らない実行は undefined。変えたファイルは、ここでは見ない。
// 「録画を残す」は見ない。撮る対象は、見本のあるタスクであり、録画を選んだタスクではないため。
function screenshotPlanOf(context: RunContext): Plan | undefined {
  const { config, deps, item, run } = context;
  const recording = config?.recording;
  if (
    recording?.screenshots !== true ||
    flowOf(item.kind) !== "implementation"
  ) {
    return undefined;
  }
  const mockupRunId = reviewDesignOf(deps, run, item.id)?.mockupRunId;
  return mockupRunId === undefined
    ? undefined
    : { command: recording.run, mockupRunId };
}

// 画像のフォルダの、書かせる場所と、残す場所。
function imagesOf({ deps, run }: RunContext): RunOutput {
  return runOutputOf(deps.dirs, run, screenshotsPath);
}

const folderOf = (context: RunContext) => imagesOf(context).kept;

/**
 * 実装の頼みに書く、撮る画面を書かせる台本のパスを決める。録画の台本と、同じファイルである。
 *
 * @param context 準備を終えた実行。設計の段階がある実行は、設計を書き終えていること。
 * @returns 台本の絶対パス。撮らない実行は undefined。
 */
export function screenshotScriptFor(context: RunContext): string | undefined {
  return screenshotPlanOf(context) === undefined
    ? undefined
    : screenScriptPathOf(context);
}

// 画像のフォルダを変える。できたかを返す。できなくても、実行の結果を変えないよう、例外にしない。
async function changeFolder(
  context: RunContext,
  change: (folder: string) => Promise<void>,
): Promise<boolean> {
  const { deps, run } = context;
  let changed = true;
  try {
    await change(folderOf(context));
  } catch (error) {
    deps.logError(`Failed to clear the screenshots of run ${run.id}:`, error);
    changed = false;
  }
  context.stop.check();
  return changed;
}

// 残す場所と、コマンドに書かせる場所の画像を消す。
async function emptyPlaces(
  { deps }: RunContext,
  images: RunOutput,
): Promise<void> {
  await deps.screenshotFiles.clear(images.kept);
  await deps.runOutputs.prepare(images);
}

const clearImages = (context: RunContext) =>
  changeFolder(context, () => emptyPlaces(context, imagesOf(context)));

// 記録と画像を消す。途中で止まっても、画像のない記録が残らないよう、記録を先に消す。
async function dropScreenshots(context: RunContext): Promise<void> {
  context.deps.runScreenshots.remove(context.run.id);
  await clearImages(context);
}

/**
 * 前の流れが、別のコミットで撮った記録と画像を消す。
 *
 * 先頭が決まるか、替わるたびに、すぐ呼ぶ。撮り直す前に止まったときに、古いコミットの画像を、今の画面として見せないためである。
 *
 * @param context 検証を通った実行。
 * @param head 検証した先頭のコミット。
 */
export async function dropOutdatedScreenshots(
  context: RunContext,
  head: string,
): Promise<void> {
  const earlier = context.deps.runScreenshots.findByRun(context.run.id);
  if (earlier === undefined || earlier.headSha === head) return;
  await dropScreenshots(context);
}

/**
 * 撮影のコマンドの途中で止まった実行を片づける。
 *
 * 録画の片づけ(`settleInterruptedRecording`)と同じ決まりである。検証を流す前に呼ぶ。
 * 途中の行は、作業のフォルダを戻してから、書きかけの画像と一緒に消す。次の入口が、撮り直す。
 * コマンドを終えた後に戻せなかった行(`needsRestore`)は、フォルダを戻し、行と画像を残す。撮り直さない。
 * 戻せなければ、実行を失敗(`publish_failed`)にする。コマンドが残したコミットを、PR に入れないため。
 *
 * @param context 準備を終えた実行。
 */
export async function settleInterruptedScreenshots(
  context: RunContext,
): Promise<void> {
  const { deps, run } = context;
  const screenshots = deps.runScreenshots.findByRun(run.id);
  if (screenshots === undefined) return;
  await settleAfterScreenCommand(context, screenshots, AFTER_COMMAND);
  if (screenshots.state === "finished") {
    if (screenshots.needsRestore === true) {
      deps.runScreenshots.save({ ...screenshots, needsRestore: false });
    }
    return;
  }
  await clearImages(context);
  deps.runScreenshots.remove(run.id);
}

// 画面ごとに、使える画像があるかを確かめる。
async function checkImages(
  context: RunContext,
  names: readonly string[],
): Promise<readonly CapturedScreen[]> {
  const { screenshotFiles } = context.deps;
  const folder = folderOf(context);
  const screens: CapturedScreen[] = [];
  for (const [index, name] of names.entries()) {
    const has = async (width: ScreenshotWidth) =>
      (await screenshotFiles.readImage(
        folder,
        screenshotFileName(index + 1, width),
      )) !== undefined;
    screens.push({
      name,
      wide: await has("wide"),
      narrow: await has("narrow"),
    });
  }
  return screens;
}

// コマンドが書いた画像のうち、使えるものだけを残し、撮った結果を決める。`failed` は、コマンドが失敗した理由。
async function keepImages(
  context: RunContext,
  failed: ScreenshotReason | undefined,
): Promise<ScreenshotResult> {
  const { screenshotFiles } = context.deps;
  const written = await screenshotFiles.readNames(folderOf(context));
  const names = written === undefined ? undefined : screenNamesOf(written);
  if (names === undefined) return screenshotResultOf(failed, undefined);
  const usable = await checkImages(context, names);
  await changeFolder(context, (folder) =>
    screenshotFiles.keepOnly(folder, screenshotFilesOf(usable)),
  );
  // 片づけに失敗するか、フォルダが差し替わると、画像を失う。ない画像を記録に書かないよう、残ったもので決める。
  const kept = await checkImages(context, names);
  context.stop.check();
  return screenshotResultOf(failed, kept);
}

const notCaptured = (reason: ScreenshotReason) => ({
  result: screenshotResultOf(reason, undefined),
});

// コマンドを流せるかを確かめてから流し、画像を確かめる。撮った結果と、作業のフォルダを戻せないままかを返す。
// `begin` は、コマンドを流す直前に呼ぶ。途中の行を書く。
async function capture(
  context: RunContext,
  command: string,
  head: string,
  begin: () => void,
): Promise<{
  readonly result: ScreenshotResult;
  readonly needsRestore?: true;
}> {
  const { deps } = context;
  if (!(await retryRestoreAfterRecording(context))) {
    return notCaptured("not_restored");
  }
  const timeLeftMs = leftOf(() => context.usage.timeLeft());
  if (timeLeftMs <= 0) return notCaptured("time_short");
  const script = await deps.recordingFiles.sizeOf(screenScriptPathOf(context));
  context.stop.check();
  if (script === undefined) return notCaptured("no_script");
  // 前の画像が残ると、今回の画像と取り違える。
  const images = imagesOf(context);
  const prepared = await changeFolder(context, async () => {
    await emptyPlaces(context, images);
    await deps.screenshotFiles.prepare(images.written);
  });
  if (!prepared) return notCaptured("no_images");
  begin();
  const failed = await runScreenCommand(context, command, {
    capMs: SCREENSHOT_LIMITS.capMs,
    timeLeftMs,
    output: { AFK_SCREENSHOTS_DIR: images.written },
  });
  const restored = await tidyWorktree(context, head, AFTER_COMMAND);
  await deps.runOutputs.take(images);
  // 失敗しても、それまでに撮れた画像は残す。
  return {
    result: await keepImages(context, failed),
    ...(restored ? {} : { needsRestore: true }),
  };
}

/**
 * リポジトリの設定の `recording` のコマンドを、撮影のために1回流し、変えた画面の画像を残す。
 *
 * PR を作るか更新する直前に、録画の後で呼ぶ。撮影の失敗や時間切れで、録画を失わないためである。`head` は、PR の先頭と一致する。
 * 設定に `recording.screenshots` があり、設計に描けた見本がある実装の流れで、画面のコードを変えたときだけ流す。
 * 同じコミットで終えた記録があれば、流し直さない。撮れなかった記録も同じである。
 * コマンドには、台本を `AFK_RECORDING_SCRIPT` で、画像を書くフォルダを `AFK_SCREENSHOTS_DIR` で渡す。どちらも絶対パスである。
 * 撮れなくても、理由を記録して進む。実行の時間を使い切っても、実行を失敗にしない。コマンドの出力は残さない。
 * 一時停止と中止は、止めずに通す。途中の行は残り、次の入口が片づける(`settleInterruptedScreenshots`)。
 *
 * @param context 検証を通った実行。
 * @param head 検証した先頭のコミット。
 * @param files PR の変更の範囲のファイルのパス。
 */
export async function captureScreens(
  context: RunContext,
  head: string,
  files: readonly string[],
): Promise<void> {
  const { deps, run } = context;
  const plan = touchesUiCode(files) ? screenshotPlanOf(context) : undefined;
  const earlier = deps.runScreenshots.findByRun(run.id);
  if (plan === undefined) {
    // 前の流れが撮った後に、直しで画面の変更がなくなった。古いコミットの画像を残さない。
    if (earlier !== undefined) await dropScreenshots(context);
    return;
  }
  if (earlier?.state === "finished" && earlier.headSha === head) return;
  const design = deps.runDesigns.findByRun(plan.mockupRunId);
  const base = {
    runId: run.id,
    headSha: head,
    mockupRunId: plan.mockupRunId,
    mockupApproved: design !== undefined && documentApproved(design),
    createdAt: deps.clock.now(),
  };
  const { result, ...left } = await capture(context, plan.command, head, () => {
    deps.runScreenshots.save({ ...base, state: "started" });
  });
  // 前の流れの画像も、書きかけの画像も、残さない。
  if (result.screens === null) await clearImages(context);
  deps.runScreenshots.save({ ...base, state: "finished", ...left, ...result });
  if (result.reason !== null) {
    deps.log(
      `The screenshots of run ${run.id} are ${result.outcome}: reason=${result.reason}`,
    );
  }
}
