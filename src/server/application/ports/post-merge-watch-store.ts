import type { PostMergeCi } from "@/server/domain/post-merge";

/**
 * マージのコミットの CI を待つタスク(状態が `merge_checking`)の、PR を作った実行とマージの記録。
 *
 * タスクごとに1つである。マージを取り込んだときの履歴(理由 `pr_merged`)が結ぶ実行を、PR を作った実行とする。
 */
export type PostMergeCheck = {
  /** PR を作った実行。 */
  readonly runId: string;
  readonly workItemId: string;
  /** リポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  /** PR の番号。 */
  readonly prNumber: number;
  /** マージのコミットの SHA。 */
  readonly mergeCommitSha: string;
  /** マージを取り込んだ時刻。 */
  readonly mergedAt: Date;
  /** マージの後の CI の結果。まだ決まっていなければ null。失敗だけは、後から成功に変わることがある。 */
  readonly ci: PostMergeCi | null;
};

/** タスクの、マージの後の CI の記録。完了にした後も、結果が決まっていれば残る。 */
export type PostMergeRecord = {
  readonly runId: string;
  readonly mergedAt: Date;
  /** マージの後の CI の結果。まだ決まっていなければ null。 */
  readonly ci: PostMergeCi | null;
};

/**
 * マージの後の CI の、対象と結果の保存先。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface PostMergeWatchStore {
  /**
   * マージのコミットの CI を待っているタスク(状態が `merge_checking`)を返す。
   *
   * 削除の印を付けたタスクも含める。元に戻したときに、待ち続けたタスクが残らないようにするため。
   * マージを取り込んだ古い順に並べる。同じ時刻なら、実行の ID の順にする。
   */
  listChecking(): readonly PostMergeCheck[];

  /**
   * タスクの、マージの後の CI の記録を返す。
   *
   * PR を作った実行のうち、マージを取り込んだ履歴(理由 `pr_merged`)を持つ、いちばん新しいものの記録である。
   *
   * @param workItemId タスクの ID。
   * @returns 記録。マージを取り込んでいなければ null。
   */
  findRecord(workItemId: string): PostMergeRecord | null;

  /**
   * マージの後の CI の結果を書く。
   *
   * タスクが CI を待っていて、結果を書き換えてよいときだけ書く(`canReplacePostMergeCi`)。
   * 書き換えてよいのは、結果がまだ決まっていないときと、失敗が成功に変わるときである。
   * 人が先に完了にしたタスクには、何も書かない。
   * 成功(`passed`)と CI がない(`none`)ときは、同じトランザクションで、タスクを完了にして、履歴に1行足す。
   * 履歴の理由は、`post_merge_ci_passed` か `post_merge_ci_none`、担い手はファクトリーである。
   * 失敗(`failed`)のときは、結果だけを書く。タスクは、後で成功を書くか、`finishRecovered` を呼ぶか、人が完了にするまで、CI を待つ状態に残る。
   *
   * @param runId PR を作った実行の ID。
   * @param result 書く結果。
   * @param at 書いた時刻。完了にするときは、終わった時刻になる。
   * @returns 書いたか。実行がないか、タスクが CI を待っていないか、書き換えてよい結果でなければ false。
   */
  recordCi(runId: string, result: PostMergeCi, at: Date): boolean;

  /**
   * 結果を決めずに、タスクを完了にする。
   *
   * タスクが CI を待っていて、結果がまだ決まっていないときだけ書く。結果は書かない。
   * 履歴の理由は `post_merge_unwatched`、担い手はファクトリーで、履歴は PR を作った実行に結ぶ。
   * CI を見張れなくなった(リポジトリをプロダクトから外した)タスクを、待たせ続けないために使う。
   *
   * @param runId PR を作った実行の ID。
   * @param at 完了にした時刻。
   * @returns 書いたか。実行がないか、タスクが CI を待っていないか、もう決まっていれば false。
   */
  releaseUnwatched(runId: string, at: Date): boolean;

  /**
   * 失敗の結果を残したまま、タスクを完了にする。
   *
   * タスクが CI を待っていて、結果が失敗のときだけ書く。
   * 履歴の理由は `post_merge_ci_recovered`、担い手はファクトリーで、履歴は PR を作った実行に結ぶ。
   * 後の変更を含む既定のブランチの CI が通り、人にしてもらうことがなくなったタスクを、待たせ続けないために使う。
   *
   * @param runId PR を作った実行の ID。
   * @param at 完了にした時刻。
   * @returns 書いたか。実行がないか、タスクが CI を待っていないか、結果が失敗でなければ false。
   */
  finishRecovered(runId: string, at: Date): boolean;
}
