import type {
  PauseReason,
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import type { RunSetup } from "@/shared/api-types";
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

/** 承認を待つ設定の案を持つ実行。 */
export type DraftAwaitingApproval = {
  readonly runId: string;
  readonly setup: RunSetup;
};

/**
 * 実行のタブの「設定の案」の節に出す、承認を待つ設定の案を決める。
 *
 * 今の実行(`currentRunOf`)が、設定の案の承認を待って一時停止している(`draft_approval`)ときだけ返す。
 * 案を持たない実行(案作りの途中、初期設定でない実行)と、ほかの理由の一時停止、終わった実行は返さない。
 * 検証が通って先へ進んだ実行は、この条件から外れるので、節は消える。
 *
 * @param run 今の実行の、結果、一時停止の理由、設定の案の記録。今の実行がなければ undefined。
 * @returns 実行の ID と設定の案。節を出さなければ undefined。
 */
export function draftAwaitingApprovalOf(
  run:
    | {
        readonly id: string;
        readonly result: RunResult;
        readonly pauseReason: PauseReason | null;
        readonly setup: RunSetup | null;
      }
    | undefined,
): DraftAwaitingApproval | undefined {
  if (
    run === undefined ||
    run.result !== "paused" ||
    run.pauseReason !== "draft_approval" ||
    run.setup === null
  ) {
    return undefined;
  }
  return { runId: run.id, setup: run.setup };
}
