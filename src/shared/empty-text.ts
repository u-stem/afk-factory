/**
 * 未完了の項目の一覧が空のときの文を決める。`afkctl list` が使う。
 * 画面は、作業項目が1件もないとき(`doneCount` が 0)の文だけを使う(一覧のどのタブも同じ)。
 *
 * 終わった項目があれば、項目がないのではなく、未完了の項目がないことを伝える。
 *
 * @param inProduct プロダクトのページか。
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
 * 終わった項目の一覧(`afkctl list --done`)が空のときの文を決める。
 *
 * @param inProduct プロダクトのページか。
 * @returns 空の表示の文。
 */
export function doneEmptyText(inProduct: boolean): string {
  return inProduct
    ? "このプロダクトの完了した作業項目はまだありません。"
    : "完了した作業項目はまだありません。";
}
