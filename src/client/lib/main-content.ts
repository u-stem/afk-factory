import { cannotHoldFocus } from "@/client/lib/focus-holder";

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
 * その要素では、フォーカスが行き場を失っているかを決める。決め方は `cannotHoldFocus`。
 *
 * 今フォーカスのある要素(`document.activeElement`)を渡せば、フォーカスが行き場を失ったかがわかる。
 * フォーカスを戻す先の要素を渡せば、その要素がもうないかがわかる。
 *
 * @param element 調べる要素。
 */
export function isFocusLost(element: Element | null): boolean {
  return cannotHoldFocus(element, document.body);
}

/**
 * 覚えておいた要素へフォーカスを戻す。その要素がもうなければ、本文の見出しへ移す。ダイアログやパレットを閉じた後に使う。
 *
 * もうないとみなす要素は `isFocusLost` で決める。
 * 移した後にフォーカスがその要素になければ(見えなくなっていたときなど)、見出しへ移す。body に落としたままにしないため。
 *
 * @param target 戻す先の要素。開く前にフォーカスのあった要素を渡す。
 * @param fallback 戻せないときに、見出しの代わりに呼ぶ関数。戻す先の代わりになる場所がある画面が渡す。
 */
export function focusOrMainHeading(
  target: Element | null,
  fallback: () => void = focusMainHeading,
) {
  if (target instanceof HTMLElement && !isFocusLost(target)) {
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return;
  }
  fallback();
}

/**
 * フォーカスが行き場を失っているときだけ、本文の見出しへ移す。押した要素が画面から消えた後に、今いる画面を伝えるために使う。
 *
 * 読み直した画面が描かれてから調べるので、次のフレームで動く。
 */
export function focusMainHeadingIfLost() {
  requestAnimationFrame(() => {
    if (isFocusLost(document.activeElement)) focusMainHeading();
  });
}
