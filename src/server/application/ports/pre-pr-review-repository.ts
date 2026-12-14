import type { PrePrReview } from "@/server/domain/pre-pr-review";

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
}
