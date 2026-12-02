/** 本文の領域の id。スキップリンクの移動先と、見出しと印(`data-arrival-focus`)を探す範囲に使う。 */
export const MAIN_CONTENT_ID = "main-content";

/**
 * 本文の見出し(h1)にフォーカスを移す。画面を移ったときや、フォーカスが行き場を失ったときに、今いる画面を読み上げソフトに伝える。
 *
 * スクロール位置は動かさない。
 */
export function focusMainHeading() {
  document
    .querySelector<HTMLElement>(`#${MAIN_CONTENT_ID} h1`)
    ?.focus({ preventScroll: true });
}

/**
 * フォーカスが行き場を失っているとき(どこにもないか、body にあるとき)だけ、本文の見出しへ移す。
 *
 * 操作の後に、フォーカスがどこへ落ちたか分からないときに使う。
 * フォーカスがほかの要素にあれば(枠の `useFocusOnNavigation` が移した先など)、上書きしない。
 */
export function focusMainHeadingIfLost() {
  const active = document.activeElement;
  if (active === null || active === document.body) focusMainHeading();
}
