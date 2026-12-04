import type { RunResult } from "@/client/features/work-items/api/work-items-api";
import { elapsedMs } from "@/client/features/work-items/lib/run-summary";
import { formatMinutes, formatUsd } from "@/client/lib/duration";

/**
 * 実行のタブの、1回の実行(回)が開いているか。
 *
 * 人が開閉した回は、その選択に従う。ほかは、一番新しい回だけを開く。
 * 新しい回が始まると、前の回は(人が開いていなければ)閉じ、新しい回が開く。今の進み具合を、開いてすぐ見られるようにするため。
 *
 * @param runId 調べる回の実行の ID。
 * @param newestRunId 一番新しい回の実行の ID。
 * @param toggled 人が開閉した回の、実行の ID と開いているか。
 */
export function isAttemptOpen(
  runId: string,
  newestRunId: string,
  toggled: ReadonlyMap<string, boolean>,
): boolean {
  return toggled.get(runId) ?? runId === newestRunId;
}

/**
 * 回の見出しの下に、開いて見る中身があるか。成功した回には、見出しより多く出すものがない。
 *
 * @param result 実行の結果。
 */
export function isAttemptExpandable(result: RunResult): boolean {
  return result !== "succeeded";
}

/**
 * 回の見出しに添える、時間と金額(`8 分 · $0.76`)。
 *
 * 時間は、進行中の回は始めてから今までで一時停止していた時間を除いたもの、ほかの回は動いていた時間(`elapsedMs`)。
 *
 * @param run 実行の結果、始めた時刻(ISO 8601)、動いていた時間と一時停止していた時間(ミリ秒)、金額(米ドル)。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 書いた文字列。
 */
export function attemptFigures(
  run: {
    readonly result: RunResult;
    readonly startedAt: string;
    readonly activeMs: number;
    readonly pausedMs: number;
    readonly costUsd: number;
  },
  now: number,
): string {
  return `${formatMinutes(elapsedMs(run, now))} · ${formatUsd(run.costUsd)}`;
}
