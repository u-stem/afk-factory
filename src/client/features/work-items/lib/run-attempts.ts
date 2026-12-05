import type {
  Run,
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  type FailureOutput,
  failureOutput,
} from "@/client/features/work-items/lib/failure-output";
import { FAILURE_LABELS } from "@/client/features/work-items/lib/run-labels";
import {
  costText,
  type CurrentPullRequest,
  currentPullRequestOf,
  elapsedMs,
  type RunLimits,
  timeText,
} from "@/client/features/work-items/lib/run-summary";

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
 * 回の見出しに添える、時間と金額(`12 分 / 1 時間`、`$1.23 / $10.00`)。
 *
 * 時間は、進行中の回は始めてから今までで一時停止していた時間を除いたもの、ほかの回は動いていた時間(`elapsedMs`)。
 * 上限は、進行中と一時停止の回にだけ添える。上限は1回の実行ごとのもので、続きから進む回でしか意味を持たないため。
 *
 * @param run 実行の結果、始めた時刻(ISO 8601)、動いていた時間と一時停止していた時間(ミリ秒)、金額(米ドル)。
 * @param limits 実行の上限。ファクトリーの状態が読めていなければ undefined で、上限を省く。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 時間と金額の文。それぞれ「値 / 上限」の組で、途中で折り返さずに出す。
 */
export function attemptFigures(
  run: {
    readonly result: RunResult;
    readonly startedAt: string;
    readonly activeMs: number;
    readonly pausedMs: number;
    readonly costUsd: number;
  },
  limits: RunLimits | undefined,
  now: number,
): readonly [time: string, cost: string] {
  const shown =
    run.result === "running" || run.result === "paused" ? limits : undefined;
  return [
    timeText(elapsedMs(run, now), shown?.timeLimitMinutes),
    costText(run.costUsd, shown?.budgetUsd),
  ];
}

/**
 * 回の見出しの下に出す PR を決める。
 *
 * 右の欄の「PR」と同じ PR の回では出さない。同じ PR を2か所に出さないため。
 * 前の回の PR(閉じた PR など)は、その回に出す。中止してやり直すと、前の回の PR は、ほかのどこにも出ないため。
 *
 * @param run 回の実行の PR の番号と URL。
 * @param currentPrUrl 右の欄の「PR」に出している PR の URL。出していなければ null。
 * @returns 出す PR の番号と URL。出さないときは undefined。
 */
export function attemptPullRequestOf(
  run: { readonly prNumber: number | null; readonly prUrl: string | null },
  currentPrUrl: string | null,
): CurrentPullRequest | undefined {
  const pullRequest = currentPullRequestOf(run);
  return pullRequest === undefined || pullRequest.url === currentPrUrl
    ? undefined
    : pullRequest;
}

/**
 * 失敗した回の中身に出すもの。
 *
 * - `reason`: 失敗の理由の文。知らせの枠に出ている回では undefined
 * - `check`: 通らなかった検証の名前
 * - `output`: 箱に出す出力(`failureOutput`)
 */
export type AttemptFailure = {
  readonly reason: string | undefined;
  readonly check: string | null;
  readonly output: FailureOutput | null;
};

/**
 * 失敗した回の中身に出すものを決める。
 *
 * 項目が失敗のとき、一番新しい回の理由は知らせの枠に出ているので、回の中では省く。
 * 前の回の理由は、ほかの場所に出ないので、その回に残す。
 *
 * @param run 回の実行の結果、失敗の種類、通らなかった検証、失敗の詳細。
 * @param newest 一番新しい回か。
 * @param itemStatus 作業項目の状態。
 * @returns 出すもの。失敗していない回と、出すものが何もない回は undefined(中身の箱ごと出さず、空の余白を残さないため)。
 */
export function attemptFailureOf(
  run: Pick<Run, "result" | "failureKind" | "failedCheck" | "failureDetail">,
  newest: boolean,
  itemStatus: WorkItemStatus,
): AttemptFailure | undefined {
  if (run.result !== "failed") return undefined;
  const reason =
    run.failureKind === null || (newest && itemStatus === "failed")
      ? undefined
      : FAILURE_LABELS[run.failureKind];
  const output = failureOutput(run);
  if (reason === undefined && run.failedCheck === null && output === null) {
    return undefined;
  }
  return { reason, check: run.failedCheck, output };
}
