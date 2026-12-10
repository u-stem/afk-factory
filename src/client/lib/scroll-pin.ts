/**
 * 目次から移った後の、現在地の印の固定。
 *
 * - none: 固定していない。印は、スクロールに合わせて、読んでいる見出しを追う
 * - moving: 目次から移る動きの途中。通り過ぎる見出しの上を、印が走らないよう、スクロールでは替えない
 * - holding: 動きが終わった。移り先の見出しが、読む位置の線に届かないとき(ページの終わりの短い節)も、押した項目に印を残す。人が次にスクロールするまで続ける
 */
export type Pin = "none" | "moving" | "holding";

/**
 * 固定を動かす出来事。
 *
 * - jump: 目次の項目を押して、見出しへ移り始めた
 * - scroll: ページがスクロールした
 * - scrollend: スクロールが止まった
 * - timeout: 移り始めてから、待つ上限の時間が過ぎた。`scrollend` に対応しないブラウザと、スクロールが起きなかったとき(すでにそこにいる、など)のため
 * - user-input: 人が、スクロールを起こす操作をした(ホイール、画面に触れる、スクロールの鍵、スクロールバーを押す)
 */
export type PinEvent =
  "jump" | "scroll" | "scrollend" | "timeout" | "user-input";

/**
 * 固定の次の段を返す。
 *
 * 動きの途中(moving)のスクロールは、目次から移った動きなので、固定を解かない。
 * 動きが終わった後(holding)のスクロールは、人のものなので、固定を解く。
 * 人が操作したときは、動きの途中でも解く。滑らかに動いている間に、ホイールなどで止めたり、向きを変えたりしたとき、印が、見ている場所に追いつくため。
 *
 * @param pin 今の段。
 * @param event 起きた出来事。
 */
export function nextPin(pin: Pin, event: PinEvent): Pin {
  switch (event) {
    case "jump":
      return "moving";
    case "scroll":
      return pin === "holding" ? "none" : pin;
    case "scrollend":
    case "timeout":
      return pin === "moving" ? "holding" : pin;
    case "user-input":
      return "none";
  }
}

/**
 * 印が、スクロールに合わせて、読んでいる見出しを追ってよいか。固定していない間だけ追う。
 *
 * @param pin 今の段。
 */
export function followsViewport(pin: Pin): boolean {
  return pin === "none";
}

// 押すとページをスクロールする鍵。空白は、`event.key` では半角の空白1文字である。
const SCROLL_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/**
 * 押した鍵が、ページをスクロールするか。
 *
 * 入力欄の中では、これらの鍵は、文字やカーソルを動かすので、スクロールしない。
 *
 * @param key `KeyboardEvent.key`。
 * @param editable 鍵が届いた先が、文字を入力する要素か。
 */
export function isScrollKey(key: string, editable: boolean): boolean {
  return !editable && SCROLL_KEYS.has(key);
}

/**
 * 押した位置が、ページのスクロールバーの上か。
 *
 * スクロールバーは、ページの内容の外(`clientWidth` と `clientHeight` の外)にある。
 * 画面の上に重なって出るスクロールバー(内容の幅を取らないもの)は、見分けられない。
 *
 * @param point 押した位置(画面の左上からの距離、px)。
 * @param viewport スクロールバーを除いた、ページの表示の大きさ(px)。
 */
export function isScrollbarPress(
  point: { readonly x: number; readonly y: number },
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return point.x >= viewport.width || point.y >= viewport.height;
}
