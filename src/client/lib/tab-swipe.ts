// 横へのスワイプで隣のタブへ移るときの、数の決まり。長さは CSS ピクセル、速さはピクセル毎ミリ秒。

// 画面の端から始まった指は、ブラウザの「戻る」と「進む」に任せる。iPhone のブラウザは、これを止められない。
const EDGE = 28;
// 指の向きを決めるまでの遊び。押しただけの指の揺れで、本文を動かさないため。
const SLOP = 10;
// 縦の動きの何倍、横へ動いたら、横のスワイプとみなすか。
const SIDEWAYS = 1.4;
// 離したときに移る、動かした長さ(画面の幅に対する割合)と、短くても移る速さと、そのときに要る長さ。
const FAR = 0.3;
const FAST = 0.45;
const FAST_MIN = 24;
// 隣のタブがない側へ引いたときに、本文が付いてくる割合。
const RESIST = 0.18;

/** 指の向き。`undecided` は、まだ決めるほど動いていない。 */
type SwipeAxis = "undecided" | "sideways" | "other";

/**
 * 指が、画面の端から始まったか。
 *
 * @param x 指が触れた所の、画面の左端からの長さ。
 * @param width 画面の幅。
 */
export function startsAtEdge(x: number, width: number): boolean {
  return x < EDGE || x > width - EDGE;
}

/**
 * 指の向きを決める。
 *
 * @param dx 始まりから右へ動いた長さ。左なら負。
 * @param dy 始まりから下へ動いた長さ。上なら負。
 * @returns 横なら `sideways`、縦か斜めなら `other`。
 */
export function swipeAxis(dx: number, dy: number): SwipeAxis {
  if (Math.hypot(dx, dy) < SLOP) return "undecided";
  return Math.abs(dx) > Math.abs(dy) * SIDEWAYS ? "sideways" : "other";
}

/**
 * 指が向かう、隣のタブの位置。
 *
 * @param dx 始まりから右へ動いた長さ。左へ動かすと、右隣のタブへ向かう。
 * @param current 選ばれているタブの位置。
 * @param count タブの数。
 * @returns 隣のタブの位置。その側にタブがなければ undefined。
 */
export function neighbourOf(
  dx: number,
  current: number,
  count: number,
): number | undefined {
  const next = dx < 0 ? current + 1 : current - 1;
  return next >= 0 && next < count ? next : undefined;
}

/**
 * 指に付いて動く、本文のずれ。隣のタブがない側では、少しだけ動く。
 *
 * @param dx 始まりから右へ動いた長さ。
 * @param hasNeighbour その側に、隣のタブがあるか。
 */
export function bodyOffset(dx: number, hasNeighbour: boolean): number {
  return hasNeighbour ? dx : dx * RESIST;
}

/**
 * 指を離したときに、隣のタブへ移るか。長く動かしたか、短くても速く払ったときに移る。
 *
 * @param dx 始まりから右へ動いた長さ。
 * @param velocity 離す直前の、右への速さ。
 * @param width 画面の幅。
 */
export function completesSwipe(
  dx: number,
  velocity: number,
  width: number,
): boolean {
  if (Math.abs(dx) >= width * FAR) return true;
  // 戻す向きに払ったときは、移らない。
  return (
    Math.abs(dx) >= FAST_MIN &&
    Math.abs(velocity) >= FAST &&
    Math.sign(velocity) === Math.sign(dx)
  );
}
