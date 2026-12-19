/**
 * フォーカスが、組(枠)の中にあるかを返す。
 *
 * 枠の外へ移るとき(`relatedTarget`)と、項目が消えたり押せなくなったりして外れたあと(`activeElement`)の、どちらにも使う。
 * 後者は、`blur` が起きないので、描き直しのたびに確かめる。
 *
 * @param group 組の枠。まだ分からなければ null。
 * @param focused フォーカスがある、または移る先の要素。どこにもなければ null。
 */
export function isFocusInside<T>(
  group: { contains(other: T | null): boolean } | null,
  focused: T | null,
): boolean {
  return group !== null && focused !== null && group.contains(focused);
}
