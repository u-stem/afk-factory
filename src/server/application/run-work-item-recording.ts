import {
  recordingVideoPath,
  type RunOutput,
  runOutputOf,
} from "@/server/application/run-paths";
import {
  leftOf,
  type RunContext,
} from "@/server/application/run-work-item-context";
import {
  runScreenCommand,
  screenScriptPathOf,
  settleAfterScreenCommand,
  tidyWorktree,
} from "@/server/application/run-work-item-screen-command";
import {
  RECORDING_LIMITS,
  type RecordingReason,
  type RunRecording,
  videoProblem,
} from "@/server/domain/recording";
import { touchesUiCode } from "@/server/domain/ui-code";
import { flowOf, keepsRecording } from "@/server/domain/work-item";

// 作業のフォルダを戻すときの、ログと失敗の詳細に書く句。
const AFTER_COMMAND = "the recording command";

// この実行が流す、録画のコマンド。録画を残さない実行は undefined。変えたファイルは、ここでは見ない。
function recordingCommandOf(context: RunContext): string | undefined {
  const { config, item, run } = context;
  return keepsRecording(run) && flowOf(item.kind) === "implementation"
    ? config?.recording?.run
    : undefined;
}

/**
 * 実装の頼みに書く、録画の操作の台本のパスを決める。
 *
 * @param context 準備を終えた実行。
 * @returns 台本の絶対パス。録画を残さない実行は undefined。
 */
export function recordingScriptFor(context: RunContext): string | undefined {
  return recordingCommandOf(context) === undefined
    ? undefined
    : screenScriptPathOf(context);
}

// 録画の、書かせる場所と、残す場所。
function videoOf({ deps, run }: RunContext): RunOutput {
  return runOutputOf(deps.dirs, run, recordingVideoPath);
}

// 録画を消す。消せたかを返す。消せなくても、実行の結果を変えないよう、例外にしない。
async function clearVideo(context: RunContext): Promise<boolean> {
  const { deps, run } = context;
  let cleared = true;
  try {
    await deps.runOutputs.prepare(videoOf(context));
  } catch (error) {
    deps.logError(`Failed to clear the recording of run ${run.id}:`, error);
    cleared = false;
  }
  context.stop.check();
  return cleared;
}

/**
 * 録画のコマンドの途中で止まった実行を片づける。
 *
 * コマンドを流す前に、途中の行を書く。一時停止かサーバーの再起動で、途中のまま残った行が、対象である。
 * 検証を流す前に呼ぶ。コマンドが残したコミットや変更を、実装の変更として扱わないため。
 * 作業のフォルダを、録画を始めたコミットに戻してから、書きかけの録画と行を消す。次の入口が、コマンドを流し直す。
 * コマンドを終えた後に戻せなかった行(`needsRestore`)も、同じに戻す。結果は決まっているので、行と録画は残し、流し直さない。
 * 戻せなければ、実行を失敗(`publish_failed`)にする。コマンドが残したコミットを、PR に入れないため。
 *
 * @param context 準備を終えた実行。
 */
export async function settleInterruptedRecording(
  context: RunContext,
): Promise<void> {
  const { deps, run } = context;
  const recording = deps.runRecordings.findByRun(run.id);
  if (recording === undefined) return;
  await settleAfterScreenCommand(context, recording, AFTER_COMMAND);
  if (recording.state === "finished") {
    if (recording.needsRestore === true) {
      deps.runRecordings.save({ ...recording, needsRestore: false });
    }
    return;
  }
  await clearVideo(context);
  deps.runRecordings.remove(run.id);
}

/**
 * 録画のコマンドの後に戻せなかった作業のフォルダを、もう一度戻す。
 *
 * 画面の撮影が、コマンドを流す前に呼ぶ。録画のコマンドが残した変更の上で、撮らないため。
 *
 * @param context 録画の段を終えた実行。
 * @returns 作業のフォルダが片づいているか。録画を流さなかった実行と、戻せていた実行では、触れずに真を返す。
 */
export async function retryRestoreAfterRecording(
  context: RunContext,
): Promise<boolean> {
  const { deps, run } = context;
  const recording = deps.runRecordings.findByRun(run.id);
  if (recording?.state !== "finished" || recording.needsRestore !== true) {
    return true;
  }
  if (!(await tidyWorktree(context, recording.headSha, AFTER_COMMAND))) {
    return false;
  }
  deps.runRecordings.save({ ...recording, needsRestore: false });
  return true;
}

// 台本を確かめてから流し、録画を確かめる。録れなかった理由(録れれば undefined)と、作業のフォルダを戻せないままかを返す。
async function record(
  context: RunContext,
  command: string,
  base: Pick<RunRecording, "runId" | "headSha" | "createdAt">,
): Promise<{
  readonly reason: RecordingReason | undefined;
  readonly needsRestore?: true;
}> {
  const { deps } = context;
  const timeLeftMs = leftOf(() => context.usage.timeLeft());
  if (timeLeftMs <= 0) return { reason: "time_short" };
  const script = await deps.recordingFiles.sizeOf(screenScriptPathOf(context));
  context.stop.check();
  if (script === undefined) return { reason: "no_script" };
  // 前の録画が残ると、今回の録画と取り違える。
  if (!(await clearVideo(context))) return { reason: "no_video" };
  deps.runRecordings.save({ ...base, state: "started" });
  const failed = await runScreenCommand(context, command, {
    capMs: RECORDING_LIMITS.capMs,
    timeLeftMs,
    output: { AFK_RECORDING_OUTPUT: videoOf(context).written },
  });
  const left = (await tidyWorktree(context, base.headSha, AFTER_COMMAND))
    ? {}
    : ({ needsRestore: true } as const);
  if (failed !== undefined) return { reason: failed, ...left };
  await deps.runOutputs.take(videoOf(context));
  const bytes = await deps.recordingFiles.sizeOf(videoOf(context).kept);
  context.stop.check();
  return { reason: videoProblem(bytes), ...left };
}

/**
 * リポジトリの設定の `recording` のコマンドを1回流し、画面の操作の録画を残す。
 *
 * PR を作るか更新する直前に、検証したブランチを確かめた後で呼ぶ。`head` は、PR の先頭と一致する。
 * 設定に `recording` があり、「録画を残す」が入の実装の流れで、画面のコードを変えたときだけ流す。
 * 同じコミットで終えた記録があれば、流し直さない。録れなかった記録も同じである。
 * コマンドには、台本を `AFK_RECORDING_SCRIPT` で、録画を書くファイルを `AFK_RECORDING_OUTPUT` で渡す。どちらも絶対パスである。
 * 録れなくても、理由を記録して進む。実行の時間を使い切っても、実行を失敗にしない。
 * 台本と録画の中身は読まない。コマンドの出力も残さない。
 * 一時停止と中止は、止めずに通す。途中の行は残り、次の入口が片づける(`settleInterruptedRecording`)。
 *
 * @param context 検証を通った実行。
 * @param head 検証した先頭のコミット。
 * @param files PR の変更の範囲のファイルのパス。
 */
export async function recordScreen(
  context: RunContext,
  head: string,
  files: readonly string[],
): Promise<void> {
  const { deps, run } = context;
  const command = recordingCommandOf(context);
  const earlier = deps.runRecordings.findByRun(run.id);
  if (command === undefined || !touchesUiCode(files)) {
    // 前の流れが録った後に、直しで画面の変更がなくなった。古いコミットの録画を残さない。
    if (earlier !== undefined) {
      await clearVideo(context);
      deps.runRecordings.remove(run.id);
    }
    return;
  }
  if (earlier?.state === "finished" && earlier.headSha === head) return;
  const base = { runId: run.id, headSha: head, createdAt: deps.clock.now() };
  const { reason, ...left } = await record(context, command, base);
  const finished = { ...base, state: "finished", ...left } as const;
  if (reason === undefined) {
    deps.runRecordings.save({ ...finished, outcome: "recorded", reason: null });
    return;
  }
  // 前の流れの録画も、書きかけの録画も、残さない。
  await clearVideo(context);
  deps.runRecordings.save({ ...finished, outcome: "not_recorded", reason });
  deps.log(`The recording of run ${run.id} has no video: reason=${reason}`);
}
