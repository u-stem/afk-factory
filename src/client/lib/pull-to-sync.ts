// 一覧の先頭を下へ引いて、同期を頼むときの、数の決まり。長さは CSS ピクセル。

import { pullOffset } from "@/client/lib/pull-down";

// 引いて開く高さの、いちばん大きな値と、そこへ近づく速さ。引くほど重くし、ここで離してよいことを、手応えで伝える。
const MOST = 150;
const SOFTNESS = 190;

/** 離すと同期を頼む高さ。流そうとしただけの指で、頼まないようにする。 */
export const SYNC_PULL_HEIGHT = 72;

/** 同期している間に、開けておく高さ。アイコンと1行の文が入る。 */
export const SYNC_REST_HEIGHT = 56;

/**
 * 指に付いて、見出しの上に開く高さ。
 *
 * @param dy 始まりから下へ動いた長さ。上なら負。
 */
export function syncPullHeight(dy: number): number {
  return MOST * (1 - Math.exp(-pullOffset(dy, false) / SOFTNESS));
}

/**
 * ここで指を離すと、同期を頼むか。
 *
 * @param height 開いている高さ(`syncPullHeight`)。
 */
export function reachesSync(height: number): boolean {
  return height >= SYNC_PULL_HEIGHT;
}
