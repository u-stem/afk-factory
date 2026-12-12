import type { MetricsPeriod } from "@/server/domain/metrics";
import type { FailedRun } from "@/server/domain/repeated-failures";
import type { WorkItemSource } from "@/server/domain/work-item";

/** 失敗した実行の読み方の絞り込み。省くと、絞らない。 */
export type RepeatedFailureFilter = {
  /** 作業項目を作った入口が、これの項目の実行は、読まない。 */
  readonly excludeSource?: WorkItemSource;
};

/** 繰り返している失敗の報告に使う、失敗した実行を記録から読む。 */
export interface RepeatedFailureSource {
  /**
   * 期間の中に始めた、失敗した実行を読む。
   *
   * 数えるのは、実装の流れの項目の実行だけである。修正の実行も含める。
   * ファクトリーが打ち切った実行(`isAbortedRun`)は除く。
   * 削除の印を付けた作業項目も読む。完全に消すまでは、記録が残るため。
   * 失敗の詳細と、エージェントの文は読まない。
   * 読み戻した値が正しくなければ、行の ID を付けた例外を投げる。
   *
   * @param period 実行を始めた時刻の期間。
   * @param filter 実行を読み飛ばす条件。省くと、すべて読む。
   */
  read(
    period: MetricsPeriod,
    filter?: RepeatedFailureFilter,
  ): readonly FailedRun[];
}
