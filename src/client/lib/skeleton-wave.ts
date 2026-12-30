// 脈の1周の長さ。Tailwind の `animate-pulse` と同じにする。
const PULSE_MS = 2000;
// 画面の左端から右端へ、波が渡る長さ。
const TRAVEL_MS = 900;

/**
 * 骨組み(`Skeleton`)の脈を、左から右へ少しずつ遅らせる `style`。全体が一斉に点滅せず、波が渡るように見える。
 *
 * 遅れは負の値にして、出た時から、脈の途中で始める。待ちはふつう1秒に満たず、遅れて始めると、波が見えないまま終わるため。
 * 動きを減らす設定では、脈そのものが止まる(`index.css`)。
 *
 * @param x 横の位置。左端が 0、右端が 1。
 */
export function waveAt(x: number): { readonly animationDelay: string } {
  return { animationDelay: `${Math.round(x * TRAVEL_MS) - PULSE_MS}ms` };
}
