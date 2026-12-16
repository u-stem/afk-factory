import type { InFlow } from "@/server/domain/gate-document";
import type {
  NewRunRequirements,
  RunRequirements,
} from "@/server/domain/requirements";

/** 実行ごとの要件の保存先。実行ごとに1件である。 */
export interface RunRequirementsRepository {
  /**
   * 要件を記録する。追加だけで、書き換えない。
   *
   * 内容の指紋(`RunRequirements.digest`)は、保存先が付ける。
   * 同じ実行の要件がすでにあれば、実行の ID を添えた例外を投げ、何も書き換えない。
   * 人が確かめた要件と、実装が読んだ要件が、ずれないようにするため。
   * 読むときは、保存した文から指紋を計算し直す。合わない行は、読み戻せない行として扱う(`findByRun`)。
   *
   * @param requirements 記録する要件。
   */
  record(requirements: NewRunRequirements): void;
  /**
   * 実行の要件を返す。
   *
   * 読み戻せない行と、保存した指紋が、文から計算し直した指紋と合わない行は、ないものとして扱う。ほかの実行と、一覧と、実行の流れを、読めなくしないため。
   *
   * @param runId 実行の ID。
   * @returns 要件。なければ undefined。
   */
  findByRun(runId: string): RunRequirements | undefined;
  /**
   * 作業項目の実行ごとの要件を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの要件。要件のない実行は持たない。
   */
  listByWorkItem(workItemId: string): ReadonlyMap<string, RunRequirements>;
  /**
   * 1つの流れの、いちばん新しい要件を返す。
   *
   * 流れは、同じ作業のフォルダを使う実行の連なりである。要件のやり直しは、新しい実行で要件を書き直すので、流れには要件が複数ある。
   * 実装は、いちばん新しい要件(人が承認した要件)に従う。入力待ちから続けた実行は、要件を書かず、この要件を引き継ぐ。
   * いちばん新しい行が読み戻せなければ、古い要件には戻らず、ないものとして扱う(`findByRun` と同じ)。人が確かめていない要件に、黙って従わないため。
   * 新しさは、要件を書いた実行の回(`InFlow`)で決める。記録した時刻は見ない。システムの時計が戻っても、新しい実行の要件が選ばれるため。
   *
   * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。
   * @returns 要件と、書いた実行の回。流れに要件がなければ undefined。
   */
  findLatestOfFlow(ownerRunId: string): InFlow<RunRequirements> | undefined;
}
