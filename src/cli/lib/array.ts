/**
 * 添字の位置の要素を読む。範囲の外なら、既定の値を返す。
 *
 * `noUncheckedIndexedAccess` のもとで、範囲の中だと分かっている添字の読みに、分岐を散らさないために使う。
 *
 * @param items 読む配列。
 * @param index 添字。
 * @param fallback 範囲の外のときに返す値。
 */
export function valueAt<T>(items: readonly T[], index: number, fallback: T): T {
  return items[index] ?? fallback;
}
