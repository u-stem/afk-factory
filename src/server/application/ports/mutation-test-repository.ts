import type { MutationTest } from "@/server/domain/mutation-test";

/** ミューテーションテストの記録の保存先。 */
export interface MutationTestRepository {
  /**
   * 記録を書く。同じ実行の同じコミットの行があれば、置き換える。
   *
   * @param test 書く記録。
   */
  save(test: MutationTest): void;
  /**
   * 途中の行を消す。終えた行は、消さない。
   *
   * @param runId 実行の ID。
   * @param headSha 検証済みのコミット。
   */
  dropStarted(runId: string, headSha: string): void;
  /**
   * 実行の記録を、古い順に返す。
   *
   * @param runId 実行の ID。
   * @returns 始めた順の記録。なければ空。
   */
  listByRun(runId: string): readonly MutationTest[];
}
