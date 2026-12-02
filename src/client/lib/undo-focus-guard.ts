import {
  cannotHoldFocus,
  type FocusCandidate,
} from "@/client/lib/focus-holder";

/**
 * 「元に戻す」で戻した要素へ、フォーカスを移してよいかを決める。
 *
 * 押した「元に戻す」が消えた直後は、フォーカスが行き場を失っているか、本文の見出しにある。
 * 戻した要素を待っている間に、ほかへフォーカスが移っていたら、引き戻さない。
 * 行き場を失ったとみなす要素は、`cannotHoldFocus` で決める。
 *
 * @param active 今フォーカスのある要素(`document.activeElement`)。
 * @param heading 本文の見出し。まだ描かれていなければ null。
 * @param body 文書の body。フォーカスが行き場を失うと、ここへ落ちる。
 */
export function mayPullFocusBack<T extends FocusCandidate>(
  active: T | null,
  heading: T | null,
  body: T,
): boolean {
  return cannotHoldFocus(active, body) || active === heading;
}
