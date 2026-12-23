import {
  recordingScriptPath,
  recordingVideoPath,
} from "@/server/application/run-paths";
import {
  leftOf,
  type RunContext,
  RunFailure,
} from "@/server/application/run-work-item-context";
import { settleWorktree } from "@/server/application/run-work-item-worktree";
import {
  RECORDING_LIMITS,
  type RecordingReason,
  type RunRecording,
  videoProblem,
} from "@/server/domain/recording";
import { workTreeOwnerId } from "@/server/domain/run";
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

function scriptPathOf({ deps, run }: RunContext): string {
  return recordingScriptPath(deps.dirs, workTreeOwnerId(run));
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
    : scriptPathOf(context);
}

// 録画を消す。消せたかを返す。消せなくても、実行の結果を変えないよう、例外にしない。
async function clearVideo(context: RunContext): Promise<boolean> {
  const { deps, run } = context;
  let cleared = true;
  try {
    await deps.recordingFiles.clear(recordingVideoPath(deps.dirs, run.id));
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
 * 戻せなければ、実行を失敗(`publish_failed`)にする。コマンドが残したコミットを、PR に入れないため。
 *
 * @param context 準備を終えた実行。
 */
export async function settleInterruptedRecording(
  context: RunContext,
): Promise<void> {
  const { deps, run } = context;
  const recording = deps.runRecordings.findByRun(run.id);
  if (recording?.state !== "started") return;
  await settleWorktree(context, recording.headSha, AFTER_COMMAND);
  await clearVideo(context);
  deps.runRecordings.remove(run.id);
}

// コマンドを流す。録れなかった理由を返す。0 で終われば undefined。
async function runInTime(
  context: RunContext,
  command: string,
  timeLeftMs: number,
): Promise<RecordingReason | undefined> {
  const { deps, run } = context;
  try {
    const result = await context.usage.runCommand(command, {
      timeoutMs: RECORDING_LIMITS.capMs,
      env: {
        AFK_RECORDING_SCRIPT: scriptPathOf(context),
        AFK_RECORDING_OUTPUT: recordingVideoPath(deps.dirs, run.id),
      },
    });
    if (result.timedOut === true) {
      // 残りのほうが短ければ、止めたのは、実行の時間の上限である。
      return timeLeftMs < RECORDING_LIMITS.capMs ? "time_short" : "timed_out";
    }
    return result.ok ? undefined : "command_failed";
  } catch (error) {
    // 流した後に、実行の時間が尽きた。この後にエージェントもコマンドも起こさないので、実行を失敗にせず、PR を作る。
    if (error instanceof RunFailure && error.kind === "time_exceeded") {
      return "time_short";
    }
    throw error;
  }
}

// コマンドの後に、作業のフォルダを戻す。
// 戻せなくても進む。push は、検証したコミットの SHA を複製から送るので、残った変更もコミットも、PR に入らない。
async function tidyWorktree(context: RunContext, head: string): Promise<void> {
  try {
    await settleWorktree(context, head, AFTER_COMMAND);
  } catch (error) {
    // 戻せなかったことは、`putBack` がログに書いてある。
    if (error instanceof RunFailure && error.kind === "publish_failed") return;
    throw error;
  }
}

// 台本を確かめてから流し、録画を確かめる。録れなかった理由を返す。録れれば undefined。
async function record(
  context: RunContext,
  command: string,
  base: Pick<RunRecording, "runId" | "headSha" | "createdAt">,
): Promise<RecordingReason | undefined> {
  const { deps, run } = context;
  const timeLeftMs = leftOf(() => context.usage.timeLeft());
  if (timeLeftMs <= 0) return "time_short";
  const script = await deps.recordingFiles.sizeOf(scriptPathOf(context));
  context.stop.check();
  if (script === undefined) return "no_script";
  // 前の録画が残ると、今回の録画と取り違える。
  if (!(await clearVideo(context))) return "no_video";
  deps.runRecordings.save({ ...base, state: "started" });
  const failed = await runInTime(context, command, timeLeftMs);
  await tidyWorktree(context, base.headSha);
  if (failed !== undefined) return failed;
  const bytes = await deps.recordingFiles.sizeOf(
    recordingVideoPath(deps.dirs, run.id),
  );
  context.stop.check();
  return videoProblem(bytes);
}

/**
 * リポジトリの設定の `recording` のコマンドを1回流し、画面の操作の録画を残す。
 *
 * PR を作る直前に、検証したブランチを確かめた後で呼ぶ。`head` は、PR の先頭と一致する。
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
  const reason = await record(context, command, base);
  const finished = { ...base, state: "finished" } as const;
  if (reason === undefined) {
    deps.runRecordings.save({ ...finished, outcome: "recorded", reason: null });
    return;
  }
  // 前の流れの録画も、書きかけの録画も、残さない。
  await clearVideo(context);
  deps.runRecordings.save({ ...finished, outcome: "not_recorded", reason });
  deps.log(`The recording of run ${run.id} has no video: reason=${reason}`);
}
