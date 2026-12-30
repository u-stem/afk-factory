/**
 * 終わっていないタスクがないときの文を決める。画面の一覧と `afktory list` が使う。
 *
 * 終わったタスクがあれば、「タスクはありません」とは言わない。画面では、すぐ下に、最近終了したものが並ぶためである。
 *
 * @param inProduct プロダクトのページか。
 * @param doneCount 同じ範囲(全体か、そのプロダクト)の、終わったタスクの数。
 * @returns 空の表示の文。
 */
export function unfinishedEmptyText(
  inProduct: boolean,
  doneCount: number,
): string {
  const scope = inProduct ? "このプロダクトの" : "";
  return doneCount === 0
    ? `${scope}タスクはまだありません。`
    : `${scope}タスクはすべて終了しています。`;
}

// 終わったタスクがないときの文。プロダクトのページでは、先頭に「このプロダクトの」を足す。
const DONE_EMPTY_TEXT = "終了したタスクはまだありません。";

/**
 * 終わったタスクがないときの文を決める。画面の履歴と `afktory list --done` が使う。
 *
 * @param inProduct プロダクトのページか。
 * @returns 空の表示の文。
 */
export function doneEmptyText(inProduct: boolean): string {
  return `${inProduct ? "このプロダクトの" : ""}${DONE_EMPTY_TEXT}`;
}
