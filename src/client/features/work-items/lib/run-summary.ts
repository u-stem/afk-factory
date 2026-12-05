import type {
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { formatMinutes, formatUsd } from "@/client/lib/duration";

const MINUTE_MS = 60_000;

/**
 * 実行の上限。ファクトリーの今の設定の値で、過去の実行にも同じ値を当てる。
 *
 * - `fixLimit`: 直しの回数の上限
 * - `timeLimitMinutes`: 時間の上限(分)
 * - `budgetUsd`: 金額の上限(米ドル)
 */
export type RunLimits = {
  readonly fixLimit: number;
  readonly timeLimitMinutes: number;
  readonly budgetUsd: number;
};

/**
 * 経った時間。進行中は今から始めた時刻と一時停止していた時間を引いたもの、ほかは動いていた時間(activeMs)。
 *
 * @param run 実行の結果、始めた時刻(ISO 8601)、動いていた時間と一時停止していた時間(ミリ秒)。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 経った時間(ミリ秒)。
 */
export function elapsedMs(
  run: {
    readonly result: RunResult;
    readonly startedAt: string;
    readonly activeMs: number;
    readonly pausedMs: number;
  },
  now: number,
): number {
  return run.result === "running"
    ? now - Date.parse(run.startedAt) - run.pausedMs
    : run.activeMs;
}

/**
 * 詳細の右の欄に出す、今の実行を選ぶ。
 *
 * 待機中に戻した項目(やり直した項目)は、前の実行を今の実行として出さない。前の実行は履歴に残る。
 *
 * @param status 作業項目の状態。
 * @param runs 作業項目の実行。新しい順。
 * @returns 一番新しい実行。待機中か、実行がなければ undefined。
 */
export function currentRunOf<R>(
  status: WorkItemStatus,
  runs: readonly R[],
): R | undefined {
  return status === "todo" ? undefined : runs[0];
}

/** 項目の今の PR の番号と URL。 */
export type CurrentPullRequest = {
  readonly number: number;
  readonly url: string;
};

/**
 * 項目の今の PR を決める。今の実行(`currentRunOf`)の PR で、詳細の右の欄の「PR」に出す。
 * 実行のタブでは、同じ PR の回のリンクを省く(`attemptPullRequestOf`)。
 *
 * @param run 今の実行の PR の番号と URL。今の実行がなければ undefined。
 * @returns PR の番号と URL。今の実行がないか、PR がなければ undefined。
 */
export function currentPullRequestOf(
  run:
    | { readonly prNumber: number | null; readonly prUrl: string | null }
    | undefined,
): CurrentPullRequest | undefined {
  if (run === undefined || run.prNumber === null || run.prUrl === null) {
    return undefined;
  }
  return { number: run.prNumber, url: run.prUrl };
}

/**
 * 経った時間を、上限と並べて書く(`12 分 / 1 時間`)。
 *
 * 上限も経った時間と同じ書き方にする。両側の単位をそろえ、比べやすくするため。
 *
 * @param ms 経った時間(ミリ秒)。
 * @param limitMinutes 時間の上限(分)。ファクトリーの状態が読めていなければ undefined で、上限を省く。
 * @returns 書いた文字列。
 */
export function timeText(ms: number, limitMinutes: number | undefined): string {
  const elapsed = formatMinutes(ms);
  return limitMinutes === undefined
    ? elapsed
    : `${elapsed} / ${formatMinutes(limitMinutes * MINUTE_MS)}`;
}

/**
 * 金額を、上限と並べて書く(`$1.23 / $10.00`)。
 *
 * @param usd 使った金額(米ドル)。
 * @param budgetUsd 金額の上限(米ドル)。ファクトリーの状態が読めていなければ undefined で、上限を省く。
 * @returns 書いた文字列。
 */
export function costText(usd: number, budgetUsd: number | undefined): string {
  const cost = formatUsd(usd);
  return budgetUsd === undefined ? cost : `${cost} / ${formatUsd(budgetUsd)}`;
}
