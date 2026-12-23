// 流れる答えに合わせて、会話の枠を下へ追うかを決める。

/** 枠のスクロールの様子(px)。DOM の要素が満たす。 */
export type ScrollMetrics = {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
};

// 終わりからこの距離までは、終わりにいるとみなす。小数の端数と、少しのずれで、追うのをやめないため。
const END_SLACK_PX = 24;

/**
 * スクロールの後に、下へ追い続けるかを決める。
 *
 * 終わりにいれば追う。上へ動いたら(利用者が読み戻した)追わない。
 * 下へ動いただけでは変えない。追う動きの知らせが届く前に文字が増えると、終わりから離れて見えるためである。
 *
 * @param following 今、追っているか。
 * @param previousTop 前の知らせのときの `scrollTop`。
 * @param metrics 今の様子。
 */
export function nextFollowing(
  following: boolean,
  previousTop: number,
  metrics: ScrollMetrics,
): boolean {
  const { scrollTop, clientHeight, scrollHeight } = metrics;
  if (scrollHeight - clientHeight - scrollTop <= END_SLACK_PX) return true;
  return scrollTop < previousTop ? false : following;
}
