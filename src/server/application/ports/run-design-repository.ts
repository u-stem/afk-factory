import type { NewRunDesign, RunDesign } from "@/server/domain/design";
import type { InFlow } from "@/server/domain/gate-document";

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
  /**
   * 1つの流れの、いちばん新しい設計を返す。
   *
   * 流れは、同じ作業のフォルダを使う実行の連なりである。設計のやり直しは、新しい実行で設計を書き直すので、流れには設計が複数ある。
   * 実装は、いちばん新しい設計(人が承認した設計)に従う。入力待ちから続けた実行は、設計を書かず、この設計を引き継ぐ。
   * いちばん新しい行が読み戻せなければ、古い設計には戻らず、ないものとして扱う(`findByRun` と同じ)。人が確かめていない設計に、黙って従わないため。
   * 新しさは、設計を書いた実行の回(`InFlow`)で決める。記録した時刻は見ない。システムの時計が戻っても、新しい実行の設計が選ばれるため。
   *
   * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
   * @returns 設計と、書いた実行の回。流れに設計がなければ undefined。
   */
  findLatestOfFlow(ownerRunId: string): InFlow<RunDesign> | undefined;
}
