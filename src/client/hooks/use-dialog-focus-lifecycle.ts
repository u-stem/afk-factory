import { useEffect, useRef } from "react";

import { movedToAnotherScreen } from "@/client/lib/arrival-focus";

/**
 * ダイアログの開閉に合わせて、フォーカスを移す。入力のダイアログと確認のダイアログが共有する。
 *
 * 閉じる動きの途中に開き直したときは、最初の要素へフォーカスを移す。
 * そのとき Radix は中身を作り直さず、onOpenAutoFocus を呼ばないため。
 * 閉じ終えたときは、開く前の要素へフォーカスを戻す。
 * 画面を移ったせいで閉じたときは戻さない。移った先の画面へは、アプリの枠(`useFocusOnNavigation`)が移す。
 *
 * @param open ダイアログが開いているか。
 * @param focusFirst 最初の要素へフォーカスを移す関数。
 * @param restoreFocus 開く前の要素へフォーカスを戻す関数。
 * @param discardFocusReturn 画面を移ったせいで閉じ終えたときに、`restoreFocus` の代わりに呼ぶ関数。
 *   覚えている戻す先の要素を、ここで捨てる。
 * @returns 閉じる動きの途中に開き直したかを決めるための `isMounted`(中身が描かれているか)、
 *   中身を外し終えたときに呼ぶ `markUnmounted`、
 *   開いたときから別の画面へ移ったかを返す `movedSinceOpen`、
 *   閉じ終えたときに呼び、画面を移っていなければ戻し、移っていれば戻す先を捨てる `returnFocusAfterClose`。
 */
export function useDialogFocusLifecycle({
  open,
  focusFirst,
  restoreFocus,
  discardFocusReturn,
}: {
  open: boolean;
  focusFirst: () => void;
  restoreFocus: () => void;
  discardFocusReturn: () => void;
}) {
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  // 開いたときのパス。閉じ終えたときに別の画面へ移っていれば、画面を移ったせいで閉じたとみなす。
  // 開いたダイアログを閉じるのは、画面の移動(枠が閉じるか、画面ごと外れる)か、その画面での操作だけであるため。
  const openedPath = useRef("");
  useEffect(() => {
    if (!open) return;
    openedPath.current = window.location.pathname;
    if (mounted.current) focusFirst();
    mounted.current = true;
    // 開閉が変わったときだけ動かす。渡される関数は描画のたびに作り直されるので、依存に入れない。
  }, [open]);

  const movedSinceOpen = () =>
    movedToAnotherScreen(openedPath.current, window.location.pathname);

  return {
    isMounted: () => mounted.current,
    markUnmounted: () => {
      mounted.current = false;
    },
    movedSinceOpen,
    returnFocusAfterClose: () => {
      // 移った先の画面へは枠が移す。後から戻すと、枠が移した先を上書きしてしまう。
      if (movedSinceOpen()) {
        discardFocusReturn();
      } else {
        restoreFocus();
      }
    },
  };
}
