// スマホの下の帯を、下へ流すと縮め、上へ少し戻すと元の大きさにするかを決める。

/**
 * 帯の大きさと、次に切り替えるまでの測り方。
 *
 * `turn` は、流す向きが変わった所の、ページの位置(px)である。
 * 元の大きさの間はいちばん上の位置を、縮んでいる間はいちばん下の位置を覚え、そこからの距離で切り替える。
 * `atEnd` は、ページの終わりにいるか。
 */
export type BarShrink = {
  readonly small: boolean;
  readonly turn: number;
  readonly atEnd: boolean;
};

// 向きを変えてから、切り替えるまでの距離(px)。指の小さな揺れで、伸び縮みしないため。
const TURN_DISTANCE_PX = 12;

// 流せる長さが、これより短いページでは、縮めない(px)。縮めても、見える所がほとんど増えないため。
const WORTH_PX = 160;

// 終わりにいるとみなす、終わりからのずれ(px)。位置は小数になり、終わりの値に届かないことがあるため。
const END_SLACK_PX = 1;

/**
 * その位置で、元の大きさでいる様子。ここから下へ流した距離を測り直す。
 *
 * @param y ページの位置(px)。
 * @returns 次の `nextBarShrink` に渡す様子。
 */
export function wideAt(y: number): BarShrink {
  return { small: false, turn: y, atEnd: false };
}

/**
 * スクロールの後の様子を返す。
 *
 * ページの一番上では、必ず元の大きさにする。
 * iOS の跳ね返りは、ページの範囲の外の位置を知らせるので、範囲に収めてから測る。
 * 終わりにいるままページが伸びたとき(作業ログの追従)は、人が流したのではないので、大きさを変えない。
 *
 * @param state 今の様子。
 * @param scrollY 今の位置(px)。
 * @param maxScrollY ページの終わりの位置(px)。
 * @returns 次の様子。
 */
export function nextBarShrink(
  state: BarShrink,
  scrollY: number,
  maxScrollY: number,
): BarShrink {
  const y = Math.max(0, Math.min(scrollY, maxScrollY));
  if (y === 0 || maxScrollY < WORTH_PX) return wideAt(y);
  const atEnd = maxScrollY - y <= END_SLACK_PX;
  const { small } = state;
  if (atEnd && state.atEnd) return { small, turn: y, atEnd };
  const turn = small ? Math.max(state.turn, y) : Math.min(state.turn, y);
  return Math.abs(y - turn) >= TURN_DISTANCE_PX
    ? { small: !small, turn: y, atEnd }
    : { small, turn, atEnd };
}
