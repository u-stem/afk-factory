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

/**
 * 保存中の状態を、閉じる動きの後まで残しているか。
 *
 * `none` は残していない。
 * `kept` は残すが、保存中の表示は止めない。保存に成功した後、閉じる前の処理(読み直しなど)を待つあいだに使う。
 * 開いたまま待つあいだは、保存中の表示を、ふだんの保存と同じ遅れで出すため。
 * `frozen` は残し、保存中の表示も止める。閉じる動きの途中に表示が替わると、ちらつきになるため。
 */
export type SaveHold = "none" | "kept" | "frozen";

/**
 * 保存中の状態の残し方を変える出来事。
 *
 * `keepAfterSuccess` は、保存に成功した後、閉じる前の処理を待ち始めたとき。
 * `holdUntilClosed` は、閉じた後に届いた結果を見せないとき。その `closeSettled` は、その時点で閉じる動きが終わっているか。
 * `closeAfterSuccess` は、保存に成功して、閉じ方を `decideSaveClose` で決めたとき。
 * `closeSettled` は閉じる動きが終わったとき。`reopened` は開き直したとき。
 */
export type SaveHoldEvent =
  | { readonly type: "keepAfterSuccess" }
  | { readonly type: "holdUntilClosed"; readonly closeSettled: boolean }
  | { readonly type: "closeAfterSuccess"; readonly decision: SaveClose }
  | { readonly type: "closeSettled" }
  | { readonly type: "reopened" };

/** 出来事の後の残し方。`release` は、保存中の状態をいま下ろすか。 */
type SaveHoldStep = { readonly hold: SaveHold; readonly release: boolean };

// 残さずに、保存中の状態をいま下ろす。
const RELEASE_NOW: SaveHoldStep = { hold: "none", release: true };

// 保存中の状態を残し、表示も止める。
const FREEZE: SaveHoldStep = { hold: "frozen", release: false };

/**
 * 出来事に合わせて、保存中の状態の残し方を決める。
 *
 * 残した状態は、閉じる動きの終わりと開き直しの、どちらでも必ず下ろす。下ろし忘れると、以降の保存がすべて断られるため。
 * 残していないときは、閉じる動きの終わりや開き直しで下ろさない。結果を待っている保存の印を消さないため。
 *
 * @param hold 今の残し方。
 * @param event 起きた出来事。
 * @returns `hold` は次の残し方。`release` は、保存中の状態をいま下ろすか。
 */
export function nextSaveHold(
  hold: SaveHold,
  event: SaveHoldEvent,
): SaveHoldStep {
  if (event.type === "keepAfterSuccess") {
    // 表示を止めていれば、止めたままにする。
    return { hold: hold === "none" ? "kept" : hold, release: false };
  }
  if (event.type === "holdUntilClosed") {
    // 閉じる動きがもう終わっていれば、待つ相手がない。
    return event.closeSettled ? RELEASE_NOW : FREEZE;
  }
  if (event.type === "closeAfterSuccess") {
    return event.decision === "reset" ? RELEASE_NOW : FREEZE;
  }
  return { hold: "none", release: hold !== "none" };
}
