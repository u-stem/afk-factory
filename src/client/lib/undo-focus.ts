import { findMainHeading, focusMainHeading } from "@/client/lib/main-content";
import {
  decideRestoredFocus,
  mayPullFocusBack,
} from "@/client/lib/undo-focus-guard";

// 戻した要素が現れるのを待つ、最大のフレーム数(約 1 秒)。
const MAX_FRAMES = 60;

// 今のフォーカスが、行き場を失っているか、本文の見出しにあるか。
function focusIsLostOrOnHeading(): boolean {
  return mayPullFocusBack(
    document.activeElement,
    findMainHeading(),
    document.body,
  );
}

function focusWhenFound(
  selector: string,
  leftAt: Element | null,
  framesLeft: number,
) {
  requestAnimationFrame(() => {
    const element = document.querySelector<HTMLElement>(selector);
    const step = decideRestoredFocus({
      lostOrOnHeading: focusIsLostOrOnHeading(),
      untouched: leftAt !== null && document.activeElement === leftAt,
      found: element !== null,
      framesLeft,
    });
    if (step === "wait") {
      focusWhenFound(selector, leftAt, framesLeft - 1);
      return;
    }
    if (step === "heading") {
      focusMainHeading();
      return;
    }
    if (step !== "focus" || element === null) return;
    element.focus();
    // 見えない要素(閉じた引き出しの中など)は、focus() を呼んでも受けない。
    // body に落としたままにしないよう、見出しへ移す。ほかへ移っていたら、引き戻さない。
    if (document.activeElement !== element && focusIsLostOrOnHeading()) {
      focusMainHeading();
    }
  });
}

/**
 * 「元に戻す」で戻した要素へ、フォーカスを移す。押した「元に戻す」は、トーストと一緒に消えるため。
 *
 * 戻した要素は、読み直した画面が描かれてから現れ、1 フレームでは早いことがある。
 * そこで、要素が現れるまで毎フレーム探し、見つかったら移す。要素が画面の外にあれば、見える位置までスクロールする。
 * 待つのは最大 60 フレーム(約 1 秒)。現れないときと、移してもフォーカスを受けないときは、本文の見出しへ移す。
 * 待っている間にほかへフォーカスが移っていたら、引き戻さない。決め方は `decideRestoredFocus`。
 *
 * @param selector 戻した要素を探すセレクタ。
 * @param leftAt 「元に戻す」を押した直後に、フォーカスのあった要素。
 *   sonner は、押した後、トーストの前にいた要素へフォーカスを返す。そこから動いていなければ、戻した要素へ移してよい。
 *   省くと、フォーカスが行き場を失っているか見出しにあるときだけ移す。
 */
export function focusRestoredElement(
  selector: string,
  leftAt: Element | null = null,
) {
  focusWhenFound(selector, leftAt, MAX_FRAMES);
}
