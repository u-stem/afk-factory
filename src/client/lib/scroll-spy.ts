/** 見出しの位置。`top` は、画面の上端から見出しの上端までの距離(px)。 */
export type HeadingPosition = {
  readonly id: string;
  readonly top: number;
};

/**
 * 読む位置の高さ(画面の上端からの距離、px)を決める。
 *
 * 画面の上から 3 割の高さである。この線を越えた見出しまでを、読み終えた(読んでいる)とみなす。
 * 見出しが画面の上端に着いてから切り替えると、目次の移動で見出しを上端へ運んだとき以外は、読んでいる節が1つ遅れて見えるため。
 *
 * @param viewportHeight 画面の高さ(px)。
 */
export function readingLine(viewportHeight: number): number {
  return Math.round(viewportHeight * 0.3);
}

/**
 * 今読んでいる見出しを決める。
 *
 * 読む位置の線(`line`)を、上から越えた見出しのうち、いちばん後ろのものである。
 * どの見出しも線に届いていなければ、最初の見出しである(文書の頭は、最初の節を読んでいる)。
 * ページの終わりまでスクロールしたとき(`atEnd`)は、最後の見出しである。
 * 終わりの節は短く、見出しが線に届かないまま、スクロールが止まるため。
 *
 * @param positions 見出しの位置。文書の順。
 * @param line 読む位置の高さ(`readingLine`)。
 * @param atEnd ページの終わりまでスクロールしているか。
 * @returns 見出しの `id`。見出しがなければ null。
 */
export function currentHeadingId(
  positions: readonly HeadingPosition[],
  line: number,
  atEnd: boolean,
): string | null {
  const first = positions[0];
  if (first === undefined) return null;
  if (atEnd) return positions.reduce((_, position) => position, first).id;
  return positions.reduce(
    (current, position) => (position.top <= line ? position : current),
    first,
  ).id;
}
