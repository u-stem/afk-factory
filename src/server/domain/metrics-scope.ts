/**
 * 期間の数字を、プロダクトとリポジトリで絞る条件。両方あれば、両方に当たる記録だけを数える。
 *
 * どちらも省ける。省いた側では絞らない。
 */
export type MetricsScope = {
  /** タスクの今のプロダクト。null は「未定」で、消したプロダクトのタスクも入る。 */
  readonly productId?: string | null | undefined;
  /** 実行が使ったリポジトリ(`owner/name`)。記録した当時の名前と、同じ表記だけが当たる。 */
  readonly repository?: string | undefined;
};
