import type {
  MetricsInput,
  MetricsPeriod,
  MetricsScope,
} from "@/server/domain/metrics";

/** 期間の数字の計算に使うものを、記録から読む。 */
export interface MetricsSource {
  /**
   * 期間の数字の計算に使うものを読む。
   *
   * PR の数字は、PR がマージされたか閉じられた時刻(確認待ちから完了か中止に移った時刻)で期間に入れる。
   * 実行の数字は、実行を始めた時刻で、やり直しは、移した時刻で期間に入れる。
   * レビューの指摘のその後は、指摘を書いたレビューの実行を始めた時刻で期間に入れる。
   * モデルごとの呼び出しは、エージェントの起動を始めた時刻(`run_launches.initialized_at`)で期間に入れる。呼び出しの記録の時刻は使わない。
   * 削除の印を付けた作業項目も読む。完全に消すまでは、記録が残るため。
   * 読み戻した値が正しくなければ、行の ID を付けた例外を投げる。
   *
   * @param period 期間。
   * @param scope どこまで読むか。省くと `full`。`series` は、区切りごとの数字が使わない分(PR とレビューの変更の要約と、PR 前のレビューと、モデルごとの呼び出し)を読まず、空か null にする。区切りは100まであり、区切りごとに読むため。
   */
  read(period: MetricsPeriod, scope?: MetricsScope): MetricsInput;
}
