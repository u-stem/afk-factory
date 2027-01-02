// 横へのスワイプで隣のタブへ移るときの、数の決まり。長さは CSS ピクセル、速さはピクセル毎ミリ秒。

// 画面の端から始まった指は、ブラウザの「戻る」と「進む」に任せる。iPhone のブラウザは、これを止められない。
const EDGE = 28;
// 指の向きを決めるまでの遊び。押しただけの指の揺れで、本文を動かさないため。
const SLOP = 10;
// 縦の動きの何倍、横へ動いたら、横のスワイプとみなすか。
// 親指は弧を描くので、45度に近い斜めまで受ける。
const SIDEWAYS = 1.05;
// 離したときに移る、動かした長さ(画面の幅に対する割合)と、短くても移る速さと、そのときに要る長さ。
const FAR = 0.2;
const FAST = 0.3;
const FAST_MIN = 16;
// 隣のタブがない側へ引いたときに、本文が付いてくる割合。
const RESIST = 0.18;

/** 離した後の滑りの曲線。画面の切り替わり(`index.css`)と同じにする。 */
export const SLIDE_EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
// その曲線の、始まりの傾き(0.72 / 0.32)。滑り始めの速さは、平均の速さの、この倍になる。
const SLIDE_START = 2.25;
// 離した後の滑りの、いちばん短い長さと、長い長さ(ミリ秒)。
const SLIDE_MIN_MS = 160;
const SLIDE_MAX_MS = 320;

/** 隣のタブとの間の空き。本文の左右の余白(20px)2つ分で、動いている間も、文字どうしがくっつかない。 */
export const TAB_GAP = 40;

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
 * 離した後に、隣のタブが着くまで滑る長さ(ミリ秒)。指の速さのまま滑り始める長さにする。
 *
 * @param distance 着くまでの長さ。
 * @param velocity 離す直前の、右への速さ。
 */
export function slideDuration(distance: number, velocity: number): number {
  const following = (SLIDE_START * distance) / Math.abs(velocity);
  return Math.min(SLIDE_MAX_MS, Math.max(SLIDE_MIN_MS, following));
}

/**
 * 隣のタブの本文を、今見えている所に上端をそろえて出すための位置。
 *
 * タブの並びが見えていれば、そのすぐ下に出す。流して隠れていれば、留まっている上の帯のすぐ下に出す。帯が留まらず、一緒に流れて隠れていれば、窓の上端に出す。
 * 着いた後に、ページを `scroll` まで流せば、見えている本文は動かない。
 *
 * @param place `pinned` は上の帯の下端、`top` は今の本文の上端(どちらも窓の上端からの長さ)。`scrolled` はページを流した長さ。
 * @returns `top` は、隣の本文の上端(窓の上端からの長さ)。`hidden` は、今の本文の上端から、そこまでの長さ。`scroll` は、着いた後にページを流す長さ。
 */
export function landingOf(place: {
  readonly pinned: number;
  readonly top: number;
  readonly scrolled: number;
}): { readonly top: number; readonly hidden: number; readonly scroll: number } {
  const top = Math.max(0, place.pinned, place.top);
  const hidden = top - place.top;
  return { top, hidden, scroll: place.scrolled - hidden };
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
