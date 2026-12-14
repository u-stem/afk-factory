import type { PostMergeCi, PostMergeProblem } from "@/server/domain/post-merge";

/** マージの後の監視の対象になる、マージされた PR。PR を作った実行ごとに1つである。 */
export type WatchedMerge = {
  /** PR を作った実行。 */
  readonly runId: string;
  /** リポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  /** PR の番号。 */
  readonly prNumber: number;
  /** マージのコミットの SHA。 */
  readonly mergeCommitSha: string;
  /** PR の向き先(既定のブランチ)。準備のときに知らなければ null で、revert は探さない。 */
  readonly defaultBranch: string | null;
  /** マージを取り込んだ時刻。 */
  readonly mergedAt: Date;
  /** マージの後の CI の結果。まだ決まっていなければ null。 */
  readonly postMergeCi: PostMergeCi | null;
  /** マージを revert したコミットを見つけた時刻。見つけていなければ null。 */
  readonly revertedAt: Date | null;
};

/** マージの後の問題(CI の失敗か revert)を持つ、PR を作った実行。 */
export type MergeProblem = {
  /** PR を作った実行。 */
  readonly runId: string;
  readonly workItemId: string;
  /** 起きた問題。 */
  readonly problem: PostMergeProblem;
  /** 人が、この問題を確認済みにしたか。 */
  readonly seen: boolean;
};

/**
 * マージの後の監視の、対象と結果の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface PostMergeWatchStore {
  /**
   * 監視の対象を返す。
   *
   * マージのコミットを持ち、マージを `sinceMs` 以後に取り込んだ実行のうち、まだ決まっていない結果があるものである。
   * まだ決まっていない結果とは、マージの後の CI の結果と、revert を見つけた時刻の、どちらかが NULL なことである。
   * 作業項目の種別が実装の流れのものだけを返す。初期設定の項目の PR は、返さない。
   * マージを取り込んだ時刻は、状態の履歴の、理由 `pr_merged` の行の時刻である。`sinceMs` と同じ時刻も含める。
   * 並びは、マージを取り込んだ古い順にする。同じ時刻なら、実行の ID の順にする。
   *
   * @param sinceMs この時刻(UTC のミリ秒)以後にマージを取り込んだものだけを返す。
   */
  listWatched(sinceMs: number): readonly WatchedMerge[];

  /**
   * マージの後の CI の結果を書く。
   *
   * まだ決まっていない実行にだけ書く。決まった結果は、後から変えない。
   * `failed` を書くときは、確認済みの印を外す。確認済みにした問題より、新しい問題だからである。
   *
   * @param runId PR を作った実行の ID。
   * @param result 書く結果。
   * @returns 書いたか。実行がないか、もう決まっていれば false。
   */
  recordCi(runId: string, result: PostMergeCi): boolean;

  /**
   * マージを revert したコミットを見つけた時刻を書く。
   *
   * まだ見つけていない実行にだけ書く。見つけた時刻は、後から変えない。
   * 確認済みの印は外す。確認済みにした問題より、新しい問題だからである。
   *
   * @param runId PR を作った実行の ID。
   * @param at 見つけた回の時計の時刻。コミットの日時ではない。
   * @returns 書いたか。実行がないか、もう見つけていれば false。
   */
  recordRevert(runId: string, at: Date): boolean;

  /**
   * 確認済みにしていない、マージの後の問題を返す。
   *
   * 問題は、CI の失敗と、revert を見つけたことである(`postMergeProblemOf`)。
   * 削除した作業項目の実行は、含めない。
   * 並びは、実行を始めた古い順にする。同じ時刻なら、実行の ID の順にする。
   */
  listUnseenProblems(): readonly MergeProblem[];

  /**
   * 作業項目の、マージの後の問題を返す。
   *
   * 問題は、マージのコミットを持つ、いちばん新しい実行のものである。
   * 確認済みにしたものも返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 問題。問題がないか、マージのコミットを持つ実行がなければ null。
   */
  findProblem(workItemId: string): MergeProblem | null;

  /**
   * 作業項目の、マージの後の問題を、確認済みにする。
   *
   * 人が見た問題(`seen`)が、今の問題と同じときだけ書く。
   * 見た後に新しい問題が増えていたら、書かずに、増えた問題を知らせたままにする。
   * 確認済みの時刻は、最後に確認済みにした時刻に更新する。
   *
   * @param workItemId 作業項目の ID。
   * @param seen 人が見た問題。
   * @param at 確認済みにした時刻。
   * @returns 書いたか。問題がないか、見た問題が今と違えば false。
   */
  markProblemSeen(
    workItemId: string,
    seen: PostMergeProblem,
    at: Date,
  ): boolean;
}
