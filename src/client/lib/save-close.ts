/**
 * 保存に成功した後に、ダイアログをどう閉じるか。
 *
 * `close` は、保存中の表示を保って閉じる。`reset` は、すぐ入力を戻す。
 * `wait` は、保存中の表示を保って、閉じる動きの終わりを待つ。
 */
type SaveClose = "close" | "reset" | "wait";

/**
 * 保存に成功した後に、ダイアログをどう閉じるかを決める。
 *
 * 閉じる動きの途中に入力を戻したり、保存中の表示を下ろしたりすると、ちらつきになる。そこで、閉じる動きの進み具合で分ける。
 *
 * @param state.open 保存の結果が届いた時点で、ダイアログが開いているか。
 * @param state.closeSettled 閉じる動きが終わっているか。開いている間は見ない。
 * @returns 開いていれば `close`。
 *   保存の途中に閉じられていて、その動きがもう終わっていれば、待つ相手がないので `reset`。
 *   閉じる動きの途中なら `wait`。
 */
export function decideSaveClose(state: {
  open: boolean;
  closeSettled: boolean;
}): SaveClose {
  if (state.open) return "close";
  return state.closeSettled ? "reset" : "wait";
}
