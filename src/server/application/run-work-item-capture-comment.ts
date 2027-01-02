import type { AttachedFile } from "@/server/application/ports/pull-request-host";
import {
  recordingVideoPath,
  screenshotsPath,
} from "@/server/application/run-paths";
import type { RunContext } from "@/server/application/run-work-item-context";
import type { RevisionScreenScript } from "@/server/application/run-work-item-prompts";
import {
  recordingScriptFor,
  recordScreen,
} from "@/server/application/run-work-item-recording";
import {
  captureScreens,
  screenshotScriptFor,
} from "@/server/application/run-work-item-screenshots";
import { scanPullRequestText } from "@/server/application/scan-before-push";
import {
  CAPTURE_VIDEO_NAME,
  captureCommentBody,
  captureCommentMarker,
  captureScreensText,
} from "@/server/domain/capture-comment";
import { screenshotFilesOf } from "@/server/domain/screenshots";
import { touchesUiCode } from "@/server/domain/ui-code";

/** PR のコメントに貼る、動作確認の結果。録画か画像が、1つ以上ある。 */
type CaptureComment = {
  /** 画面の見出しと画像の参照。走査を通してある。画像がなければ空。 */
  readonly screens: string;
  /** 画像のファイルの名前。 */
  readonly images: readonly string[];
  readonly video: boolean;
};

const commentsCaptures = ({ config }: RunContext): boolean =>
  config?.recording?.comment === true;

/**
 * 修正の実行で、直した後の画面を録って撮る。PR のコメントに貼る設定のときだけ行う。
 *
 * 貼らない設定では、直した後の録画と画像を見せる所がないので、時間を使わない。
 * 録る条件と撮る条件は、PR を作る実行と同じである(`recordScreen`、`captureScreens`)。
 *
 * @param context 検証を通った、修正の実行。
 * @param head 検証した先頭のコミット。
 * @param files この実行が変えたファイルのパス。
 * @returns 画面のコードを変えた実行で、録画と撮影の段を終えたか。ほかの条件に合わず、コマンドを流さなかったときも含む。
 */
export async function captureRevision(
  context: RunContext,
  head: string,
  files: readonly string[],
): Promise<boolean> {
  if (!commentsCaptures(context)) return false;
  // 画面のコードの変更がなくても呼ぶ。前の流れが残した録画と画像を、中で片づけるため。
  await recordScreen(context, head, files);
  await captureScreens(context, head, files);
  return touchesUiCode(files);
}

/**
 * 修正の実行の頼みに書く、録画と撮影の台本を決める。
 *
 * @param context 準備を終えた、修正の実行。
 * @returns 台本。直した後に録りも撮りもしない実行は undefined。
 */
export function revisionScreenScriptFor(
  context: RunContext,
): RevisionScreenScript | undefined {
  if (!commentsCaptures(context)) return undefined;
  const screens = screenshotScriptFor(context);
  const records = recordingScriptFor(context);
  const path = screens ?? records;
  return path === undefined
    ? undefined
    : {
        path,
        records: records !== undefined,
        screens: screens !== undefined,
      };
}

/**
 * この実行が残した録画と画像から、PR に貼るものを決める。
 *
 * 画面の名前は、エージェントが書いた文なので、秘密の値の走査にかける。通らなければ、名前を書かず、番号だけにする。録画と画像の中は、走査できない。
 * 走査の間も、一時停止と中止を受ける。`enterCritical` より前に呼ぶ。
 *
 * @param context 録画と撮影の段を終えた実行。
 * @param head 検証した先頭のコミット。違うコミットの録画と画像は、貼らない。
 * @returns 貼るもの。貼らない設定か、残した録画も画像もなければ undefined。
 */
export async function prepareCaptureComment(
  context: RunContext,
  head: string,
): Promise<CaptureComment | undefined> {
  if (!commentsCaptures(context)) return undefined;
  const { deps, run } = context;
  const shots = deps.runScreenshots.findByRun(run.id);
  const screens =
    shots?.state === "finished" && shots.headSha === head
      ? (shots.screens ?? [])
      : [];
  const recording = deps.runRecordings.findByRun(run.id);
  const video =
    recording?.state === "finished" &&
    recording.outcome === "recorded" &&
    recording.headSha === head;
  const images = screenshotFilesOf(screens);
  if (images.length === 0) {
    return video ? { screens: "", images, video } : undefined;
  }
  const verdict = await scanPullRequestText(deps.leaks, context.stop, {
    title: "",
    body: screens.map(({ name }) => name).join("\n"),
  });
  return {
    screens: captureScreensText(screens, verdict.kind === "clean"),
    images,
    video,
  };
}

/**
 * 録画と画像を、PR の会話のコメントに貼る。本文には載せず、リポジトリにも入れない。
 *
 * 画像を先に送る。録画が大きくて断られても、画像は残るため。
 * 貼れなければ、理由をログにも書く。
 * PR を作るか更新し終える区間(`enterCritical` の後)で呼ぶ。gh の呼び出しには時間の上限があるので、止める合図を長くは待たせない。
 *
 * @param context PR を作ったか、更新した実行。
 * @param comment 貼るもの(`prepareCaptureComment`)。なければ、何もしない。
 * @param target `number` は PR の番号、`sha` は push したコミット。
 * @returns 成功の実行の `failureDetail` に足す英語の行。貼れなかったときの1行だけで、貼れたか、貼るものがなければ空。
 */
export async function postCaptureComment(
  context: RunContext,
  comment: CaptureComment | undefined,
  target: { readonly number: number; readonly sha: string },
): Promise<readonly string[]> {
  if (comment === undefined) return [];
  const { deps, run } = context;
  const { screens, images, video } = comment;
  const folder = screenshotsPath(deps.dirs, run.id);
  const files: readonly AttachedFile[] = [
    ...images.map((name) => ({
      name,
      open: () => deps.screenshotFiles.readImage(folder, name),
    })),
    ...(video
      ? [
          {
            name: CAPTURE_VIDEO_NAME,
            open: () =>
              deps.recordingVideos.open(recordingVideoPath(deps.dirs, run.id)),
          },
        ]
      : []),
  ];
  const posted = await deps.pullRequests.commentWithFiles({
    fullName: run.repository,
    number: target.number,
    body: captureCommentBody({
      runId: run.id,
      sha: target.sha,
      screens,
      video,
    }),
    marker: captureCommentMarker(run.id, target.sha),
    files,
  });
  if (posted.ok) return [];
  // 成功した実行の `failureDetail` は、画面にも `afktory show` の表示にも出ない。貼れなかったわけを、ログで追えるようにする。
  deps.log(
    `Could not post all of the recording and the screenshots of run ${run.id}: ${posted.detail}`,
  );
  return [
    `could not post all of the recording and the screenshots to the pull request: ${posted.detail}`,
  ];
}
