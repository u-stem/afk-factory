/**
 * 開いている画面が、生きているプロダクトのページなら、そのプロダクトの ID を返す。
 *
 * パスだけで合わせると、消えたプロダクトや知らない ID の 404 の画面も、プロダクトのページに合ってしまう。
 * そのため、一覧にある ID のときだけプロダクトのページとして扱い、それ以外は `/` と同じ流れにする。
 *
 * @param matchedId パスから取り出したプロダクトの ID。プロダクトのページでなければ undefined。
 * @param products 生きているプロダクトの一覧。読めていなければ空。
 * @returns 一覧にある ID ならその ID。ほかは undefined。
 */
export function productPageId(
  matchedId: string | undefined,
  products: readonly { readonly id: string }[],
): string | undefined {
  if (matchedId === undefined) return undefined;
  return products.some((product) => product.id === matchedId)
    ? matchedId
    : undefined;
}
