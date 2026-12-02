/** 本文の領域の id。スキップリンクの移動先と、見出しと印(`data-arrival-focus`)を探す範囲に使う。 */
export const MAIN_CONTENT_ID = "main-content";

/**
 * 本文の見出し(h1)にフォーカスを移す。画面を移ったときや、フォーカスが行き場を失ったときに、今いる画面を読み上げソフトに伝える。
 *
 * スクロール位置は動かさない。
 */
export function focusMainHeading() {
  findMainHeading()?.focus({ preventScroll: true });
}

/**
 * 本文の見出し(h1)を探す。
 *
 * @returns 見出しの要素。まだ描かれていなければ null。
 */
export function findMainHeading(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`#${MAIN_CONTENT_ID} h1`);
}

/**
 * 覚えておいた要素へフォーカスを戻す。その要素がもうなければ、本文の見出しへ移す。ダイアログやパレットを閉じた後に使う。
 *
 * もうないとみなすのは、要素がないとき、body のとき、文書から外れたとき、閉じる動きの途中のダイアログ(引き出しを含む)の中にあるとき。
 * 閉じる途中のダイアログの中の要素は、すぐに外れて、フォーカスが body に落ちるため。
 *
 * @param target 戻す先の要素。開く前にフォーカスのあった要素を渡す。
 */
export function focusOrMainHeading(target: Element | null) {
  if (
    target instanceof HTMLElement &&
    target !== document.body &&
    target.isConnected &&
    target.closest('[role="dialog"][data-state="closed"]') === null
  ) {
    target.focus({ preventScroll: true });
    return;
  }
  focusMainHeading();
}
