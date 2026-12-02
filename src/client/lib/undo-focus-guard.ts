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

/**
 * 戻した要素を探す1フレームで、フォーカスをどうするか。
 *
 * `leave` は動かさない。`focus` は戻した要素へ移す。`wait` は次のフレームでまた探す。`heading` は本文の見出しへ移す。
 */
type RestoredFocusStep = "leave" | "focus" | "wait" | "heading";

/**
 * 「元に戻す」で戻した要素を探す1フレームで、フォーカスをどうするかを決める。
 *
 * 待つ間にほかへフォーカスが移っていたら、引き戻さない。
 * 引き戻してよいのは、フォーカスが行き場を失っているか本文の見出しにあるとき(`mayPullFocusBack`)と、
 * 「元に戻す」を押した直後の場所から動いていないとき。
 * 戻した要素が最後まで現れなければ、本文の見出しへ移す。ただし、行き場を失っているか見出しにあるときだけにする。
 * 押した直後の場所(入力欄など)に残っているなら、そこから動かさない。
 *
 * @param state.lostOrOnHeading 今のフォーカスが、行き場を失っているか、本文の見出しにあるか。
 * @param state.untouched 今のフォーカスが、「元に戻す」を押した直後の場所から動いていないか。
 * @param state.found 戻した要素が描かれているか。
 * @param state.framesLeft このフレームを含めて、探せる残りのフレーム数。
 * @returns このフレームですること。
 */
export function decideRestoredFocus(state: {
  lostOrOnHeading: boolean;
  untouched: boolean;
  found: boolean;
  framesLeft: number;
}): RestoredFocusStep {
  if (!state.lostOrOnHeading && !state.untouched) return "leave";
  if (state.found) return "focus";
  if (state.framesLeft > 1) return "wait";
  return state.lostOrOnHeading ? "heading" : "leave";
}
