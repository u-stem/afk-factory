/**
 * 一覧の列で、ある範囲が見えるようにするための、いちばん近いスクロールの位置を決める。
 *
 * もう見えていれば、動かさない。列より高い範囲は、上端を見せる。
 *
 * @param view 列の、今のスクロールの位置と高さ。
 * @param block 見せたい範囲の、列の中身の上端からの位置と高さ。
 * @param margin 範囲の上下に空ける余白。
 * @returns 新しいスクロールの位置。単位はどれも px。
 */
export function scrollTopToShow(
  view: { readonly scrollTop: number; readonly height: number },
  block: { readonly top: number; readonly height: number },
  margin: number,
): number {
  const highest = block.top - margin;
  const lowest = block.top + block.height + margin - view.height;
  return Math.max(0, Math.min(highest, Math.max(lowest, view.scrollTop)));
}
