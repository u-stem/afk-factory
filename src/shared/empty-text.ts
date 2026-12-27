/**
 * 終わっていない項目がないときの文を決める。画面の一覧と `afkctl list` が使う。
 *
 * 終わった項目があれば、項目がないのではなく、終わっていない項目がないことを伝える。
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
    : `${scope}終わっていない作業項目はありません。`;
}

// 終わった項目がないときの文。プロダクトのページでは、先頭に「このプロダクトの」を足す。
const DONE_EMPTY_TEXT = "終了した作業項目はまだありません。";

/**
 * 終わった項目がないときの文を決める。画面の履歴と `afkctl list --done` が使う。
 *
 * @param inProduct プロダクトのページか。
 * @returns 空の表示の文。
 */
export function doneEmptyText(inProduct: boolean): string {
  return `${inProduct ? "このプロダクトの" : ""}${DONE_EMPTY_TEXT}`;
}
