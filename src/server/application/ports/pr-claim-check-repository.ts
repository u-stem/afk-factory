import type { ClaimCheck } from "@/server/domain/pr-claim-check";

/** PR の本文の確かめの結果の保存先。実行ごとに1行である。 */
export interface PrClaimCheckRepository {
  /**
   * 実行の結果を保存する。同じ実行の結果があれば、置き換える。
   *
   * 再開した実行が、新しい本文を確かめ直したときに、前の結果を残さないため。
   *
   * @param runId 本文を書いた実行の ID。
   * @param check 保存する結果。
   * @param at 保存する時刻。置き換えたときは、新しい時刻に替える。
   */
  save(runId: string, check: ClaimCheck, at: Date): void;
  /**
   * 実行の結果を返す。
   *
   * 読み戻せない行は、`failed` で、理由が `unreadable_record` の結果として返す。
   *
   * @param runId 実行の ID。
   * @returns 結果。なければ undefined。
   */
  find(runId: string): ClaimCheck | undefined;
  /**
   * 実行の結果を消す。なければ何もしない。
   *
   * 確かめた本文を、PR に書かなかったときに、その結果を、PR の結果として残さないため。
   *
   * @param runId 実行の ID。
   */
  remove(runId: string): void;
}
