// 画面いっぱいの面を、下へ払って閉じるときの、数の決まり。長さは CSS ピクセル、速さはピクセル毎ミリ秒。

// 指の向きを決めるまでの遊び。押しただけの指の揺れで、面を動かさないため。
const SLOP = 6;
// 触れたまま動かさずにいたら、引く指とみなさない時間(ms)。長押しは、文字を選ぶ操作である。
const HOLD_MS = 350;
// 閉じない面を引いたときに、面が付いてくる割合。
const RESIST = 0.12;
// 離したときに閉じる、引いた長さ(画面の高さに対する割合)と、短くても閉じる速さと、そのときに要る長さ。
const FAR = 0.25;
const FAST = 0.7;
const FAST_MIN = 40;
// 離すときの指の揺れとみなす、上への速さ。これより速く上へ戻したら、閉じるのをやめたとみなす。
const TAKEN_BACK = -0.1;

/** 指の向き。`undecided` は、まだ決めるほど動いていない。 */
type PullAxis = "undecided" | "down" | "other";

/**
 * 指が、面を下へ引こうとしているかを決める。
 *
 * @param dx 始まりから右へ動いた長さ。左なら負。
 * @param dy 始まりから下へ動いた長さ。上なら負。
 * @param heldMs 触れてからの時間。
 */
export function pullAxis(dx: number, dy: number, heldMs: number): PullAxis {
  if (heldMs > HOLD_MS) return "other";
  if (Math.hypot(dx, dy) < SLOP) return "undecided";
  return dy > Math.abs(dx) ? "down" : "other";
}

/**
 * 指に付いて動く、面のずれ。遊びの分を除くので、引き始めに跳ばない。
 *
 * @param dy 始まりから下へ動いた長さ。
 * @param stays 離しても閉じない面か。少しだけ動かして、閉じないことを伝える。
 */
export function pullOffset(dy: number, stays: boolean): number {
  return Math.max(0, dy - SLOP) * (stays ? RESIST : 1);
}

/**
 * 指を離したときに、面を閉じるか。長く引いたか、短くても速く払ったときに閉じる。
 *
 * @param offset 面のずれ。
 * @param velocity 離す直前の、下への速さ。
 * @param height 画面の高さ。
 */
export function completesPull(
  offset: number,
  velocity: number,
  height: number,
): boolean {
  if (velocity < TAKEN_BACK) return false;
  return offset >= height * FAR || (offset >= FAST_MIN && velocity >= FAST);
}
