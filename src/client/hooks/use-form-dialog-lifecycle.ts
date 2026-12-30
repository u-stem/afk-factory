import { useLayoutEffect, useRef } from "react";

import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { IN_VIEW } from "@/client/lib/focus-in-view";

/**
 * 入力のダイアログで、開閉に合わせてフォーカスとフォームを扱う。
 *
 * 開いたら、最初の欄へフォーカスを移す。閉じる動きの途中に開き直したときも同じにする(`useDialogFocusLifecycle`)。
 * 閉じる動きの途中に開き直したときは、最初の描画だけ、中身の CSS の transition を止める。
 * 前の開き方の状態(エラーの赤い枠など)から、新しい開き方の色へ動いて見えないようにするため。
 * 閉じる動きが終わったら、フォームを戻し、フォーカスを戻す。
 * 画面を移ったせいで閉じたときは、フォーカスを戻さない。移った先の画面へは、アプリの枠(`useFocusOnNavigation`)が移す。
 *
 * @param open ダイアログが開いているか。
 * @param focusFirst 最初の欄へフォーカスを移す関数。渡す指定を、そのまま `focus` に渡す。
 * @param resetAfterClose 閉じる動きが終わったときに、フォームを戻す関数。
 * @param restoreFocus 閉じる動きが終わったときに、フォーカスを戻す関数。開いたときから別の画面へ移っていれば呼ばない。
 * @param discardFocusReturn 画面を移ったせいで閉じ終えたときに、`restoreFocus` の代わりに呼ぶ関数。
 *   覚えている戻す先の要素を、ここで捨てる。
 * @param onRestart ダイアログに固有の状態を、開いたときの状態に戻す関数。
 *   閉じる動きが終わったときと、その途中に開き直したときに呼ぶ。開き直したときは、描画の前に呼ぶ。
 * @returns `FormDialog` にそのまま渡す props。
 */
export function useFormDialogLifecycle({
  open,
  focusFirst,
  resetAfterClose,
  restoreFocus,
  discardFocusReturn,
  onRestart,
}: {
  open: boolean;
  focusFirst: (options: FocusOptions) => void;
  resetAfterClose: () => void;
  restoreFocus: () => void;
  discardFocusReturn: () => void;
  onRestart?: () => void;
}) {
  const { isMounted, markUnmounted, returnFocusAfterClose } =
    useDialogFocusLifecycle({
      open,
      focusFirst: () => focusFirst(IN_VIEW),
      restoreFocus,
      discardFocusReturn,
    });
  const contentRef = useRef<HTMLDivElement>(null);

  // 開き直したときは、描画の前に、ダイアログに固有の状態を戻す。古い状態が一瞬でも描かれないようにするため。
  // あわせて、エラーを消した欄などの色が動かないよう、中身の transition を止める(index.css の `data-reopening`)。
  // 描画の前に付けるので、最初の描画から、新しい開き方の色で描かれる。
  // requestAnimationFrame は描画の前に呼ばれる。1回目で外すと、色の変化と transition の戻りが同じ描画に入って、色が動く。
  // そこで、最初の描画を終えた後の、2回目で外す。色はもう変わらないので、transition が戻っても動かない。
  // isMounted は useDialogFocusLifecycle の useEffect が立てるので、初めて開いた描画のここでは、まだ false である。
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!open || !isMounted() || content === null) return;
    onRestart?.();
    content.toggleAttribute("data-reopening", true);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        content.toggleAttribute("data-reopening", false);
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      content.toggleAttribute("data-reopening", false);
    };
  }, [open]);

  return {
    contentRef,
    onOpenAutoFocus: (event: Event) => {
      event.preventDefault();
      focusFirst(IN_VIEW);
    },
    onCloseAutoFocus: (event: Event) => {
      // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。戻す先へ自分で移す。
      event.preventDefault();
      // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
      // 捨てた入力も、ここで戻る。
      resetAfterClose();
      onRestart?.();
      returnFocusAfterClose();
    },
    onExitComplete: markUnmounted,
  };
}
