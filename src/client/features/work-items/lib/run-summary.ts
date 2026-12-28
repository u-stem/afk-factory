/** タスクの今の PR の番号と URL。 */
export type CurrentPullRequest = {
  readonly number: number;
  readonly url: string;
};

/**
 * タスクの今の PR を決める。今の実行(`currentRunOf`)の PR で、詳細の右の欄の「PR」に出す。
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
