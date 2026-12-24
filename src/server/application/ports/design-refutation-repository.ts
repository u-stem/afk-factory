import type { NewRunDesign } from "@/server/domain/design";
import type {
  DesignDraftRecord,
  DesignRefutation,
  FinishedDesignRefutation,
  ReceivedObjections,
  RefutationResult,
} from "@/server/domain/design-refutation";

/** 設計の反証の記録の保存先。実行ごとに1件である。 */
export interface DesignRefutationRepository {
  /**
   * 実行の反証の記録を返す。
   *
   * 終えた行を読み戻せなければ、終えられなかった記録(`unreadable_record`)にする。
   * 途中の行を読み戻せなければ、ないものとして扱う。呼ぶ側が、設計から書き直せるようにするため。
   *
   * @param runId 実行の ID。
   * @returns 記録。なければ undefined。
   */
  findByRun(runId: string): DesignRefutation | undefined;
  /**
   * 作業項目の実行ごとの、終えた反証の記録を返す。
   *
   * @param workItemId 作業項目の ID。
   * @returns 実行の ID ごとの記録。途中の記録と、記録のない実行は持たない。
   */
  listByWorkItem(
    workItemId: string,
  ): ReadonlyMap<string, FinishedDesignRefutation>;
  /**
   * 反証の前の設計を書く(`drafted`)。
   *
   * 同じ実行の行があれば、置き換える。呼ぶのは、使える記録がないとき(`findByRun` が undefined のとき)だけである。
   *
   * @param draft 書けた設計と、使った金額と時間。
   */
  start(draft: DesignDraftRecord): void;
  /**
   * 受け取った反論を書く(`objected`)。
   *
   * @param runId 実行の ID。
   * @param received 受け取った反論と、除いた反論。
   */
  recordObjections(runId: string, received: ReceivedObjections): void;
  /**
   * 反証を終え(`finished`)、同じトランザクションで、実行の設計を記録する。
   *
   * 設計だけがあって反証が途中の実行と、その逆を、残さないため。
   * 設計の記録の決まりは、`RunDesignRepository.record` と同じである。
   *
   * @param refutation 終えた反証。始めた時刻は、前の行の値を残す。
   * @param design 実行の設計。
   */
  finish(
    refutation: Pick<
      FinishedDesignRefutation,
      "runId" | "costUsd" | "activeMs"
    > &
      RefutationResult,
    design: NewRunDesign,
  ): void;
}
