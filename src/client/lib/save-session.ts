/**
 * 保存の結果が届いたとき、その保存を始めた開き方から見て、ダイアログがどうなっているか。
 *
 * `current` は、同じ開き方のまま開いている。`closed` は、同じ開き方のまま閉じている(閉じる動きの途中か、閉じ終えている)。
 * `superseded` は、閉じて開き直されている。開き直した後に、また閉じていても同じ。
 */
type SaveSession = "current" | "closed" | "superseded";

/**
 * 保存の結果が届いたとき、結果を見せてよいかを分ける。
 *
 * 閉じて開き直された後に、古い保存の結果で、新しい開き方を閉じたり、入力を戻したり、画面を移したり、エラーを出したりしないため。
 * 開き直した後にまた閉じていても、閉じていく中身は新しい開き方のものなので、`closed` でなく `superseded` にする。
 *
 * @param state.open 結果が届いた時点で、ダイアログが開いているか。
 * @param state.startedAt 保存を始めたときの、開いた回数。
 * @param state.opens 結果が届いた時点の、開いた回数。
 * @returns 回数が違えば `superseded`。回数が同じなら、開いていれば `current`、閉じていれば `closed`。
 */
export function judgeSaveSession(state: {
  open: boolean;
  startedAt: number;
  opens: number;
}): SaveSession {
  if (state.startedAt !== state.opens) return "superseded";
  return state.open ? "current" : "closed";
}
