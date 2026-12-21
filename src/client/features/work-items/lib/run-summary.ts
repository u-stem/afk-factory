import type { WorkItemStatus } from "@/shared/api-types";
import { currentRunOf } from "@/shared/current-run";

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

/**
 * 項目の今の PR に、PR 後のレビューを自動で頼んだことを決める。詳細の右の欄の「危険度」の下に出す。
 *
 * 頼んだことは、PR を作った実行だけが持つ。同じ PR の実行のうち、持っている実行のものを使う(`currentRiskOf` と同じ決まり)。
 *
 * @param status 作業項目の状態。
 * @param runs 作業項目の実行。新しい順。
 * @returns 頼んだ理由。今の実行がないか、PR がないか、同じ PR に頼んだ実行がなければ undefined。
 */
export function currentAutoReviewOf<AutoReview>(
  status: WorkItemStatus,
  runs: readonly {
    readonly prNumber: number | null;
    readonly autoReview: AutoReview | null;
  }[],
): AutoReview | undefined {
  const current = currentRunOf(status, runs);
  if (current === undefined || current.prNumber === null) return undefined;
  return (
    runs.find(
      (run) => run.prNumber === current.prNumber && run.autoReview !== null,
    )?.autoReview ?? undefined
  );
}
