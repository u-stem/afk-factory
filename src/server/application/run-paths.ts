/**
 * 実行の作業のフォルダ(worktree)の絶対パスを返す。
 *
 * 作る側も、続きを探す側も、片付ける側も、同じパスを使う。場所の決まりを、ここに1つだけ持つ。
 *
 * @param dirs `runs` は、実行の場所を置くフォルダの絶対パス。
 * @param runId 作業のフォルダを持つ実行の ID。
 * @returns 実行の作業のフォルダの絶対パス。
 */
export function workTreePath(
  dirs: { readonly runs: string },
  runId: string,
): string {
  return `${dirs.runs}/${runId}/worktree`;
}
