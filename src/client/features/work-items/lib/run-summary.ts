import type {
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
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
