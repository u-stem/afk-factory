/**
 * 作業項目の画面が受け取る、生きているプロダクト。作った順に並ぶ。
 *
 * app が、ルートの loader が読む一覧から props で渡す。機能どうしの import を避けるため、形はこの機能が持つ。
 */
export type ProductOption = { readonly id: string; readonly name: string };

/** 作業項目のプロダクトとして、画面に出すもの。 */
export type ProductAttribute =
  | { readonly kind: "hidden" }
  | { readonly kind: "unassigned" }
  | { readonly kind: "product"; readonly product: ProductOption };

/**
 * 作業項目のプロダクトを、画面に出す形にする。
 *
 * 生きているプロダクトが1つもなければ出さない。選択欄と行のプロダクト名と揃えるため。
 * ID が一覧にないのは、一覧が古いか読めなかったときだけで、未定と偽らずに出さない。
 *
 * @param productId 作業項目の効いているプロダクトの ID。null なら未定。
 * @param products 生きているプロダクトの一覧。
 * @returns 出さない(`hidden`)、未定(`unassigned`)、プロダクト(`product`)のどれか。
 */
export function productAttribute(
  productId: string | null,
  products: readonly ProductOption[],
): ProductAttribute {
  if (products.length === 0) return { kind: "hidden" };
  if (productId === null) return { kind: "unassigned" };
  const product = products.find((candidate) => candidate.id === productId);
  return product === undefined
    ? { kind: "hidden" }
    : { kind: "product", product };
}
