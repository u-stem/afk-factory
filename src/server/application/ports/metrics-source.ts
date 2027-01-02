import type {
  MetricsInput,
  MetricsPeriod,
  SeriesMetricsInput,
} from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";

/** 期間の数字の計算に使うものを、記録から読む。 */
export interface MetricsSource {
  /**
   * 期間の数字の計算に使うものを読む。
   *
   * PR の数字は、PR がマージされたか閉じられた時刻(確認待ちから完了か中止に移った時刻)で期間に入れる。
   * 実行の数字は、実行を始めた時刻で、やり直しは、移した時刻で期間に入れる。
   * レビューの指摘のその後は、指摘を書いたレビューの実行を始めた時刻で期間に入れる。
   * モデルごとの呼び出し(モデルと effort の組ごとの分も)は、エージェントの起動を始めた時刻(`run_launches.initialized_at`)で期間に入れる。呼び出しの記録の時刻は使わない。
   * 文書のやり直しは、頼んだ時刻で、門に着いた回数は、着いた時刻で期間に入れる。
   * 修正依頼は、依頼で始めた実行の開始時刻で、PR を閉じたやり直しは、やり直した時刻で、確認待ちに移った回数は、移った時刻で期間に入れる。
   * 内部エラーは、起きた時刻で、予期しない停止は、止まった後の起動の時刻で期間に入れる。
   * 差し戻しは、人が書いた注文と依頼の文と、実行の答えの文を読まない。
   * 削除の印を付けたタスクも読む。完全に消すまでは、記録が残るため。
   * 読み戻した値が正しくなければ、行の ID を付けた例外を投げる。
   *
   * 絞り込みは、数字の元になる実行で決める。やり直しの数だけは、プロダクトをタスクで、リポジトリをやり直す前の最後の実行で決める。
   * 内部エラーと予期しない停止は、プロダクトもリポジトリも記録していないので、絞り込んでも、いつも全体を返す。
   *
   * @param period 期間。
   * @param scope 絞り込み。省くと絞らない。
   */
  read(period: MetricsPeriod, scope?: MetricsScope): MetricsInput;

  /**
   * 期間の並びの、期間ごとの数字の計算に使うものを、まとめて読む。
   *
   * 期間が増えても、記録を読む回数は増えない。期間は100まであり、期間ごとに読むと、同じ記録の表を、その数だけ読み直すためである。
   * 期間への入れ方は、`read` と同じである。期間だけの欄(`PeriodOnlyMetric`)が使う分は、読まない。変更の要約と、始めた実行のタスクもその1つで、null にする。
   *
   * @param periods 古い順で、重ならない期間。
   * @param scope 絞り込み。当て方は `read` と同じである。省くと絞らない。
   * @returns `periods` と同じ順の、期間ごとに読んだもの。
   */
  readSeries(
    periods: readonly MetricsPeriod[],
    scope?: MetricsScope,
  ): readonly SeriesMetricsInput[];

  /** 実行の記録にあるリポジトリを、重複なしで、名前の順に返す。登録を外したものも返す。 */
  repositories(): readonly string[];
}
