// 画面が自分で流した位置を覚え、人が流したのと見分ける。

// 小数の端数で、別の位置とみなさないためのずれ(px)。
const SLACK_PX = 1;

let put = Number.NaN;

/**
 * 画面が自分で流した後の位置を覚える。流した直後に呼ぶ。
 *
 * @param y 流した後の、ページの位置(px)。
 */
export function noteOwnScroll(y: number): void {
  put = y;
}

/**
 * 今の位置が、画面が自分で流した後のままか。`scroll` の知らせが、人の操作によるものかを見分けるのに使う。
 *
 * @param y 今の、ページの位置(px)。
 */
export function restsWhereItWasPut(y: number): boolean {
  return Math.abs(y - put) <= SLACK_PX;
}
