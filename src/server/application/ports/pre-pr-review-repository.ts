import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type {
  FinishedPrePrReviewFix,
  LaterResolution,
  PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";

/** PR 前のレビューの記録の保存先。 */
export interface PrePrReviewRepository {
  /**
   * 記録を足す。同じ実行の同じコミットの記録は、足せない。
   *
   * @param review 足す記録。
   */
  record(review: PrePrReview): void;
  /**
   * 実行の記録を、古い順に返す。
   *
   * @param runId 実行の ID。
   * @returns 記録した順の記録。なければ空。
   */
  listByRun(runId: string): readonly PrePrReview[];
  /**
   * 作業項目の実行ごとの記録を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの、記録した順の記録。記録のない実行は持たない。
   */
  listByWorkItem(
    workItemId: string,
  ): ReadonlyMap<string, readonly PrePrReview[]>;
  /**
   * 指摘を直す段を始めた記録(`started`)を足す。エージェントを起こす前に書く。
   *
   * 同じ実行の同じコミットの記録は、足せない。
   *
   * @param fix 実行、レビューしたコミット、始めた時刻。
   */
  startFix(fix: {
    readonly runId: string;
    readonly headSha: string;
    readonly createdAt: Date;
  }): void;
  /**
   * 直しの結果を書く。途中の行があれば、その行を結果に書き換え、なければ足す。
   *
   * 途中の行の `createdAt` は、書き換えても変えない。
   *
   * @param fix 終えた直しの記録。
   */
  finishFix(fix: FinishedPrePrReviewFix): void;
  /**
   * 途中の行を消す。終えた行は、消さない。
   *
   * 何も残さずに止まった直しを、やり直すために使う。
   *
   * @param runId 実行の ID。
   * @param headSha レビューしたコミット。
   */
  dropStartedFix(runId: string, headSha: string): void;
  /**
   * 実行の直しの記録を、古い順に返す。
   *
   * @param runId 実行の ID。
   * @returns 始めた順の記録。なければ空。
   */
  listFixesByRun(runId: string): readonly PrePrReviewFix[];
  /**
   * PR を作った後の修正で解けたと確かめた指摘を残す。同じ番号の行は、置き換える。空の並びなら、何も書かない。
   *
   * @param runId PR を作った実行の ID。確かめた修正の実行ではない。
   * @param headSha レビューしたコミット。直しの記録の `headSha` である。
   * @param resolutions 確かめた指摘。番号は重ならない。`commit` は完全な SHA である。
   * @param at 確かめた時刻。
   */
  saveLaterResolutions(
    runId: string,
    headSha: string,
    resolutions: readonly LaterResolution[],
    at: Date,
  ): void;
  /**
   * PR を作った後の修正で解けたと確かめた指摘を返す。
   *
   * 解いたコミットが、今の PR にまだあるかは、確かめない。
   *
   * @param runId PR を作った実行の ID。
   * @param headSha レビューしたコミット。
   * @returns 番号の順の指摘。なければ空。
   */
  listLaterResolutions(
    runId: string,
    headSha: string,
  ): readonly LaterResolution[];
  /**
   * 作業項目の実行ごとの直しの記録を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの、始めた順の記録。記録のない実行は持たない。
   */
  listFixesByWorkItem(
    workItemId: string,
  ): ReadonlyMap<string, readonly PrePrReviewFix[]>;
}
