import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";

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
 * 状況のタブでは、同じ PR の回のリンクを省く(`attemptPullRequestOf`)。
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
 * 項目の今の PR の危険度を決める。詳細の右の欄の「危険度」に出す。
 *
 * 今の実行(`currentRunOf`)が、危険度を決めていないことがある。衝突の解消の実行は、差分を読まないので決めない。
 * そのときは、同じ PR の実行のうち、危険度を持つ、いちばん新しい実行のものを使う。
 * 別の PR の実行のものは使わない。やり直しで、PR が替わったときに、前の PR の危険度を出さないため。
 *
 * @param status 作業項目の状態。
 * @param runs 作業項目の実行。新しい順。
 * @returns 危険度。今の実行がないか、PR がないか、同じ PR に危険度を持つ実行がなければ undefined。
 */
export function currentRiskOf<Risk>(
  status: WorkItemStatus,
  runs: readonly {
    readonly prNumber: number | null;
    readonly risk: Risk | null;
  }[],
): Risk | undefined {
  const current = currentRunOf(status, runs);
  if (current === undefined || current.prNumber === null) return undefined;
  return (
    runs.find((run) => run.prNumber === current.prNumber && run.risk !== null)
      ?.risk ?? undefined
  );
}
