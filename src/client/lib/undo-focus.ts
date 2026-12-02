import {
  findMainHeading,
  focusMainHeading,
  isFocusLost,
} from "@/client/lib/main-content";
import { mayPullFocusBack } from "@/client/lib/undo-focus-guard";

// 戻した要素が現れるのを待つ、最大のフレーム数(約 1 秒)。見つからなければ諦める。
const MAX_FRAMES = 60;

function focusWhenFound(selector: string, framesLeft: number) {
  requestAnimationFrame(() => {
    // 待っている間にほかへ移っていたら、引き戻さない。
    if (
      !mayPullFocusBack(
        document.activeElement,
        findMainHeading(),
        document.body,
      )
    ) {
      return;
    }
    const element = document.querySelector<HTMLElement>(selector);
    if (element !== null) {
      element.focus();
      return;
    }
    if (framesLeft > 1) focusWhenFound(selector, framesLeft - 1);
  });
}

/**
 * 「元に戻す」で戻した要素へ、フォーカスを移す。押した「元に戻す」は、トーストと一緒に消えるため。
 *
 * 戻した要素は、読み直した画面が描かれてから現れ、1 フレームでは早いことがある。
 * そこで、要素が現れるまで毎フレーム探し、見つかったら移す。要素が画面の外にあれば、見える位置までスクロールする。
 * 待つのは最大 60 フレーム(約 1 秒)で、見つからなければ諦める。
 * 待っている間にほかへフォーカスが移っていたら、引き戻さない(`mayPullFocusBack`)。
 *
 * @param selector 戻した要素を探すセレクタ。
 */
export function focusRestoredElement(selector: string) {
  focusWhenFound(selector, MAX_FRAMES);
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
