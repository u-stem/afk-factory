import { useEffect, useRef } from "react";

/**
 * 入力のダイアログで、開閉に合わせてフォーカスとフォームを扱う。
 *
 * 開いたら、最初の欄へフォーカスを移す。閉じる動きの途中に開き直したときも同じにする。
 * 閉じる動きが終わったら、フォームを戻し、フォーカスを戻す。
 *
 * @param open ダイアログが開いているか。
 * @param focusFirst 最初の欄へフォーカスを移す関数。
 * @param resetAfterClose 閉じる動きが終わったときに、フォームを戻す関数。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。
 * @param onRestart ダイアログに固有の状態を、開いたときの状態に戻す関数。
 *   閉じる動きが終わったときと、その途中に開き直したときに呼ぶ。
 * @returns `FormDialog` にそのまま渡す props。
 */
export function useFormDialogLifecycle({
  open,
  focusFirst,
  resetAfterClose,
  restoreFocus,
  onRestart,
}: {
  open: boolean;
  focusFirst: () => void;
  resetAfterClose: () => void;
  restoreFocus: () => void;
  onRestart?: () => void;
}) {
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  useEffect(() => {
    if (!open) return;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりに最初の欄へ移す。
    if (mounted.current) {
      focusFirst();
      onRestart?.();
    }
    mounted.current = true;
    // 開閉が変わったときだけ動かす。渡される関数は描画のたびに作り直されるので、依存に入れない。
  }, [open]);

  return {
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault();
      focusFirst();
    },
    onCloseAutoFocus: (event: Event) => {
      // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。戻す先へ自分で移す。
      event.preventDefault();
      // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
      // 破棄した入力も、ここで戻る。
      resetAfterClose();
      onRestart?.();
      restoreFocus();
    },
    onExitComplete: () => {
      mounted.current = false;
    },
  };
}
