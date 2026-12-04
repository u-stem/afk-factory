/** 作業項目の一覧の表示。`unfinished` は未完了の項目を区切って並べ、`done` は終わった項目を1本に並べる。 */
export type WorkItemView = "unfinished" | "done";

/**
 * 未完了の表示に並ぶ項目の数を数える。表示の切り替えに添える。
 *
 * @param items 未完了の一覧。全体の項目を、絞らずに渡す。
 * @param productId 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。
 * @returns 項目の数。
 */
export function unfinishedCountOf(
  items: readonly { readonly productId: string | null }[],
  productId: string | undefined,
): number {
  return productId === undefined
    ? items.length
    : items.filter((item) => item.productId === productId).length;
}

/**
 * 未完了の表示が空のときの文を決める。
 *
 * 終わった項目があれば、項目がないのではなく、未完了の項目がないことを伝える。
 *
 * @param inProduct プロダクトのページの作業項目のタブか。
 * @param doneCount 同じ範囲(全体か、そのプロダクト)の、終わった項目の数。
 * @returns 空の表示の文。
 */
export function unfinishedEmptyText(
  inProduct: boolean,
  doneCount: number,
): string {
  const scope = inProduct ? "このプロダクトの" : "";
  return doneCount === 0
    ? `${scope}作業項目はまだありません。`
    : `${scope}未完了の作業項目はありません。`;
}

/**
 * 完了の表示が空のときの文を決める。
 *
 * @param inProduct プロダクトのページの作業項目のタブか。
 * @returns 空の表示の文。
 */
export function doneEmptyText(inProduct: boolean): string {
  return inProduct
    ? "このプロダクトの完了した作業項目はまだありません。"
    : "完了した作業項目はまだありません。";
}
