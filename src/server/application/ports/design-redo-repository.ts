import type { DesignRedo } from "@/server/domain/design";

/**
 * 設計のやり直しの保存先。
 *
 * やり直しを足すのは、作業項目の保存先(`WorkItemRepository.redoDesign`)である。
 * 前の実行を終えることと、新しい実行と、作業項目の履歴を、同じトランザクションで書くため。
 */
export interface DesignRedoRepository {
  /**
   * 実行が、設計のやり直しで足された実行なら、そのやり直しを返す。
   *
   * @param runId 実行の ID。やり直しの設計を書く、新しい実行の ID である。
   * @returns やり直し。やり直しで足された実行でなければ undefined。
   */
  findByRun(runId: string): DesignRedo | undefined;

  /**
   * 作業項目のやり直しを、新しい実行の ID ごとに返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 新しい実行の ID ごとのやり直し。やり直しのない項目は空。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, DesignRedo>;

  /**
   * 1つの流れで頼んだやり直しを、古い順に返す。
   *
   * 設計を書き直す実行と、実装の実行が、人の注文をすべて読むために使う。
   * 古い順は、頼んだ時刻の順で、同じ時刻なら実行の ID の順である。
   *
   * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
   * @returns やり直しの並び。やり直しのない流れは空。
   */
  listInFlow(ownerRunId: string): readonly DesignRedo[];

  /**
   * 1つの流れで、頼んだやり直しの数を返す。
   *
   * 流れは、同じ作業のフォルダを使う実行の連なりである。やり直しの新しい実行は、連なりの最初の実行の作業のフォルダを使う。
   * 準備からやり直した流れ(「やり直す」で始めた新しい実行)は、別の流れで、数え直す。
   *
   * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
   */
  countInFlow(ownerRunId: string): number;
}
