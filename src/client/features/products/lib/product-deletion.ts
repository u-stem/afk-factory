/**
 * プロダクトを消す前に、確認のダイアログを出すかを判定する。
 *
 * 確認は、ほかの対象に波及する削除にだけ出す。属する作業項目があれば、消すとそれらが未定になる。
 *
 * @param workItemCount 属する作業項目のうち、生きているものの数。
 */
export function confirmsDeletion(workItemCount: number): boolean {
  return workItemCount > 0;
}
