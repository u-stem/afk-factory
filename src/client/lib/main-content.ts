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
