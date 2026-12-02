/**
 * 保存の結果が届いたとき、その保存を始めた開き方から見て、ダイアログがどうなっているか。
 *
 * `current` は、同じ開き方のまま開いている。`closed` は、閉じている(閉じる動きの途中か、閉じ終えている)。
 * `superseded` は、閉じて開き直されていて、今の開き方は別のものである。
 */
type SaveSession = "current" | "closed" | "superseded";

/**
 * 保存の結果が届いたとき、結果を見せてよいかを分ける。
 *
 * 閉じて開き直された後に、古い保存の結果で、新しい開き方を閉じたり、画面を移したり、エラーを出したりしないため。
 *
 * @param state.open 結果が届いた時点で、ダイアログが開いているか。
 * @param state.startedAt 保存を始めたときの、開いた回数。
 * @param state.opens 結果が届いた時点の、開いた回数。
 * @returns 開いていなければ `closed`。開いていて回数が同じなら `current`。回数が違えば `superseded`。
 */
export function judgeSaveSession(state: {
  open: boolean;
  startedAt: number;
  opens: number;
}): SaveSession {
  if (!state.open) return "closed";
  return state.startedAt === state.opens ? "current" : "superseded";
}
