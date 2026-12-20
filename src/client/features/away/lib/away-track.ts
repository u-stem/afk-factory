import type { AwayView } from "@/shared/api-types";

/**
 * このタブが、自分の操作の結果として知っていること。
 *
 * 画面の状態の読み直しは、飛行中の古い読みを待つので、操作の後に読み直しても、古い値が残ることがある。
 * そのため、サーバーの答えを、読み直しの値より先に使う。
 * - `started`: 離席を始めた答えの様子。読み直しの値が追いつくまで、幕に出す
 * - `endedId`: 終えた離席の ID。読み直しの値が同じ ID を持っていたら、終わったものとして扱う
 */
export type AwayTrack = {
  readonly started: AwayView | null;
  readonly endedId: string | null;
};

/** 何も操作していないタブ。 */
export const NO_TRACK: AwayTrack = { started: null, endedId: null };

/**
 * 幕に使う離席の様子を決める。
 *
 * 読み直しの値(`loaded`)が、このタブが終えた離席なら、終わったものとして扱い、何もないとする。
 * 読み直しの値が空で、このタブが始めた離席があれば、その答えを使う(読み直しが追いつくまで)。
 * ほかのタブが次の離席を始めたときは、その離席を使う。
 *
 * @param loaded ルートの loader が読んだ、続いている離席の様子。離席中でなければ null。
 * @param track このタブが知っていること。
 * @returns 幕に使う離席の様子。離席中でなければ null。
 */
export function effectiveAwayOf(
  loaded: AwayView | null,
  track: AwayTrack,
): AwayView | null {
  const read = loaded !== null && loaded.id === track.endedId ? null : loaded;
  if (read !== null) return read;
  return track.started !== null && track.started.id !== track.endedId
    ? track.started
    : null;
}

/**
 * 読み直しの値が追いついたら、始めた答えを捨てる。
 *
 * 追いついたあとは、読み直しの値が正しい。ほかのタブが離席を終えたときに、始めた答えが幕を残し続けないため。
 * ただし、終えた離席の ID を覚えたまま、読み直しの値が、その離席を読んでいるときは、捨てない。
 * 終えた後に始めた離席の答えが、まだ読み直しに現れていないためである。
 * 終えた離席の ID は、捨てない。遅れて届く古い値を、後からも打ち消すため。
 *
 * @param loaded ルートの loader が読んだ、続いている離席の様子。
 * @param track このタブが知っていること。
 * @returns 捨てた後の値。捨てるものがなければ、受け取った値そのもの。
 */
export function settleTrack(
  loaded: AwayView | null,
  track: AwayTrack,
): AwayTrack {
  if (track.started === null || loaded === null) return track;
  // 終えた離席を、読み直しが、まだ読んでいる。始めた答えは、その後のものなので、まだ要る。
  if (loaded.id === track.endedId) return track;
  return { started: null, endedId: track.endedId };
}
