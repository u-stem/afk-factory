import { findMainHeading, focusMainHeading } from "@/client/lib/main-content";
import {
  decideRestoredFocus,
  mayPullFocusBack,
} from "@/client/lib/undo-focus-guard";

// 戻した要素が現れるのを待つ、最大のフレーム数(約1秒)。
const MAX_FRAMES = 60;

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
    // 見えない要素(スマホの幅の、隠れたサイドバーの中など)は、focus() を呼んでも受けない。
    // body に落としたままにしないよう、見出しへ移す。ほかへ移っていたら、引き戻さない。
    if (document.activeElement !== element && focusIsLostOrOnHeading()) {
      focusMainHeading();
    }
  });
}

/**
 * 「元に戻す」で戻した要素へ、フォーカスを移す。押した「元に戻す」は、トーストと一緒に消えるため。
 *
 * 戻した要素は、読み直した画面が描かれてから現れ、1フレームでは早いことがある。
 * そこで、要素が現れるまで毎フレーム探し、見つかったら移す。要素が画面の外にあれば、見える位置までスクロールする。
 * 待つのは最大60フレーム(約1秒)。現れないときと、移してもフォーカスを受けないときは、本文の見出しへ移す。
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

/**
 * 「元に戻す」を押した後に、フォーカスのある要素を返す。`focusRestoredElement` の `leftAt` に渡す。
 *
 * トーストの「元に戻す」(toaster.tsx の undoAction)は、押したボタンを blur してから、渡した関数を呼ぶ。
 * sonner は、フォーカスがトーストへ入ったときに、その前の要素を覚えている(リストの onFocus の relatedTarget)。
 * blur でフォーカスがトーストから出ると、リストの onBlur の中で、その要素へ同期で focus() を戻す。
 * そのため、渡した関数の中で読む activeElement は、押したボタンではなく、sonner が戻した先(外した後なら入力欄)になる。
 * ボタンを押した時点(blur の前)に読むと、トーストと一緒に消えるボタンを覚えてしまい、戻した行へ移せない。
 *
 * @returns 今フォーカスのある要素。「元に戻す」に渡した関数の中で呼ぶ。
 */
export function focusLeftByUndo(): Element | null {
  return document.activeElement;
}
