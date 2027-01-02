// スマホの下の帯を、下へ流すと縮め、上へ少し戻すと元の大きさにするかを決める。

/**
 * 帯の大きさと、次に切り替えるまでの測り方。
 *
 * `turn` は、流す向きが変わった所の、ページの位置(px)である。
 * 元の大きさの間はいちばん上の位置を、縮んでいる間はいちばん下の位置を覚え、そこからの距離で切り替える。
 */
export type BarShrink = { readonly small: boolean; readonly turn: number };

// 向きを変えてから、切り替えるまでの距離(px)。指の小さな揺れで、伸び縮みしないため。
const TURN_DISTANCE_PX = 12;

// 流せる長さが、これより短いページでは、縮めない(px)。縮めても、見える所がほとんど増えないため。
const WORTH_PX = 160;

/**
 * その位置で、元の大きさでいる様子。ここから下へ流した距離を測り直す。
 *
 * @param y ページの位置(px)。
 * @returns 次の `nextBarShrink` に渡す様子。
 */
export function wideAt(y: number): BarShrink {
  return { small: false, turn: y };
}

/**
 * 人が流したのではなく、画面が自分で移った後の様子。大きさは変えず、そこから測り直す。
 *
 * ページの一番上へ移ったときだけは、元の大きさにする。
 *
 * @param state 今の様子。
 * @param y 移った後の、ページの位置(px)。
 * @returns 次の様子。
 */
export function carriedTo(state: BarShrink, y: number): BarShrink {
  return y <= 0 ? wideAt(0) : { small: state.small, turn: y };
}

/**
 * 人が流した後の様子を返す。
 *
 * ページの一番上では、必ず元の大きさにする。
 * iOS の跳ね返りは、ページの範囲の外の位置を知らせるので、範囲に収めてから測る。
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
  const { small } = state;
  const turn = small ? Math.max(state.turn, y) : Math.min(state.turn, y);
  return Math.abs(y - turn) >= TURN_DISTANCE_PX
    ? { small: !small, turn: y }
    : { small, turn };
}
