import type { MetricsInput, MetricsPeriod } from "@/server/domain/metrics";

/** 期間の数字の計算に使うものを、記録から読む。 */
export interface MetricsSource {
  /**
   * 期間の数字の計算に使うものを読む。
   *
   * PR の数字は、PR がマージされたか閉じられた時刻(確認待ちから完了か中止に移った時刻)で期間に入れる。
   * 実行の数字は、実行を始めた時刻で、やり直しは、移した時刻で期間に入れる。
   * レビューの指摘のその後は、指摘を書いたレビューの実行を始めた時刻で期間に入れる。
   * 削除の印を付けた作業項目も読む。完全に消すまでは、記録が残るため。
   * 読み戻した値が正しくなければ、行の ID を付けた例外を投げる。
   */
  read(period: MetricsPeriod): MetricsInput;
}
