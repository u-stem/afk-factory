import type { NewRunDesign, RunDesign } from "@/server/domain/design";

/** 実行ごとの設計の保存先。実行ごとに1件である。 */
export interface RunDesignRepository {
  /**
   * 設計を記録する。追加だけで、書き換えない。
   *
   * 内容の指紋(`RunDesign.digest`)は、保存先が付ける。
   * 同じ実行の設計がすでにあれば、実行の ID を添えた例外を投げ、何も書き換えない。
   * 人が確かめた設計と、実装が読んだ設計が、ずれないようにするため。
   * 読むときは、保存した文から指紋を計算し直す。合わない行は、読み戻せない行として扱う(`findByRun`)。
   *
   * @param design 記録する設計。
   */
  record(design: NewRunDesign): void;
  /**
   * 実行の設計を返す。
   *
   * 読み戻せない行と、保存した指紋が、文から計算し直した指紋と合わない行は、ないものとして扱う。ほかの実行と、一覧と、実行の流れを、読めなくしないため。
   *
   * @param runId 実行の ID。
   * @returns 設計。なければ undefined。
   */
  findByRun(runId: string): RunDesign | undefined;
  /**
   * 作業項目の実行ごとの設計を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの設計。設計のない実行は持たない。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, RunDesign>;
}
