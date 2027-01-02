/**
 * 今の変更が画面に描かれた後に呼ぶ。
 *
 * 押したことへの反応を、重い処理より先に見せるのに使う。重い処理の間は、画面が描き直されないため。
 * `requestAnimationFrame` は描く前に呼ばれるので、その次の番まで待つ。
 *
 * @param run 描いた後に呼ぶ関数。
 */
export function afterPaint(run: () => void): void {
  requestAnimationFrame(() => setTimeout(run));
}
