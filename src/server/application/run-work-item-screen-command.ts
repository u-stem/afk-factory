import { recordingScriptPath } from "@/server/application/run-paths";
import {
  type RunContext,
  RunFailure,
} from "@/server/application/run-work-item-context";
import { settleWorktree } from "@/server/application/run-work-item-worktree";
import { workTreeOwnerId } from "@/server/domain/run";

/**
 * 録画と撮影のコマンドが読む、台本のパスを決める。同じ台本を使う。
 *
 * @param context 準備を終えた実行。
 * @returns 台本の絶対パス。ファイルがあるとは限らない。
 */
export function screenScriptPathOf({ deps, run }: RunContext): string {
  return recordingScriptPath(deps.dirs, workTreeOwnerId(run));
}

/**
 * 画面を動かすコマンドを、時間を区切って流す。
 *
 * 後にエージェントもコマンドも起こさないので、実行の時間が尽きても、VM が使えなくなっても、実行を失敗にしない。
 * 一時停止と中止は、止めずに通す。
 *
 * @param context 検証を通った実行。
 * @param command 流すコマンド。準備で読んだ設定から決める。
 * @param options `capMs` は、コマンドの時間の上限(ミリ秒)。`timeLeftMs` は、流す前に読んだ、実行の時間の残り(ミリ秒)。`output` は、書く場所を伝える環境変数。台本のパスは、ここで足す。
 * @returns 失敗した理由。0 で終われば undefined。
 */
export async function runScreenCommand(
  context: RunContext,
  command: string,
  options: {
    readonly capMs: number;
    readonly timeLeftMs: number;
    readonly output: Readonly<Record<string, string>>;
  },
): Promise<"command_failed" | "timed_out" | "time_short" | undefined> {
  const { capMs, timeLeftMs, output } = options;
  try {
    const result = await context.usage.runCommand(command, {
      timeoutMs: capMs,
      env: { AFK_RECORDING_SCRIPT: screenScriptPathOf(context), ...output },
    });
    if (result.timedOut === true) {
      // 残りのほうが短ければ、止めたのは、実行の時間の上限である。
      return timeLeftMs < capMs ? "time_short" : "timed_out";
    }
    return result.ok ? undefined : "command_failed";
  } catch (error) {
    // 流した後に、実行の時間が尽きた。この後にエージェントもコマンドも起こさないので、実行を失敗にせず、PR を作る。
    if (error instanceof RunFailure && error.kind === "time_exceeded") {
      return "time_short";
    }
    // VM が使えなくなっても、この後は VM を使わないので、PR を作る。
    if (error instanceof RunFailure && error.kind === "sandbox_failed") {
      return "command_failed";
    }
    throw error;
  }
}

/**
 * 画面を動かすコマンドの後に、作業のフォルダを戻す。戻せなくても、実行を失敗にしない。
 *
 * 戻せなくても進めるのは、push が、検証したコミットの SHA を複製から送り、残った変更もコミットも PR に入らないためである。
 * 戻せなかったことは、呼ぶ側が記録に残す。PR を作り終える前に止まると、再開した実行が検証し直すため。
 *
 * @param context 検証を通った実行。
 * @param head 検証済みのコミット。
 * @param after 何の後に戻すか。ログに書く、英語の句。
 * @returns 戻せたか。
 */
export async function tidyWorktree(
  context: RunContext,
  head: string,
  after: string,
): Promise<boolean> {
  try {
    await settleWorktree(context, head, after);
    return true;
  } catch (error) {
    // 戻せなかったことは、`putBack` がログに書いてある。
    if (error instanceof RunFailure && error.kind === "publish_failed") {
      return false;
    }
    throw error;
  }
}

/**
 * 画面を動かすコマンドが残した変更を、前の流れが片づけていなければ、作業のフォルダを戻す。
 *
 * 片づいた記録では、触れない。検証の直しが、後から足したコミットを消さないためである。
 * 戻せなければ、実行を失敗(`publish_failed`)にする。コマンドが残したコミットを、PR に入れないため。
 *
 * @param context 準備を終えた実行。
 * @param record コマンドの記録。
 * @param after 何の後に戻すか。ログと失敗の詳細に書く、英語の句。
 */
export async function settleAfterScreenCommand(
  context: RunContext,
  record: {
    readonly headSha: string;
    readonly state: "started" | "finished";
    readonly needsRestore?: boolean;
  },
  after: string,
): Promise<void> {
  if (record.state === "finished" && record.needsRestore !== true) return;
  await settleWorktree(context, record.headSha, after);
}
