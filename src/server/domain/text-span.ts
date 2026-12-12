/** 元の文の中の範囲。`end` は、範囲の後ろ。 */
export type Span = { readonly start: number; readonly end: number };

/**
 * 範囲の並びから、与えた範囲と重なる、最初の範囲を探す。
 *
 * @param sorted 始まりの順に並んだ、重ならない範囲。
 * @param start 探す範囲の始まり。
 * @param end 探す範囲の後ろ。空の範囲は、1文字として探す。
 */
export function findOverlap<T extends Span>(
  sorted: readonly T[],
  start: number,
  end: number,
): T | undefined {
  // 後ろ(`end`)が、`start` より大きい、最初の範囲を、二分探索で探す。
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted.slice(middle, middle + 1).some((range) => range.end > start)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  const found = sorted[low];
  return found !== undefined && found.start < Math.max(end, start + 1)
    ? found
    : undefined;
}
