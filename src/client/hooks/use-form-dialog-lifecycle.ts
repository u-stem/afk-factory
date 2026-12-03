import { useEffect, useLayoutEffect, useRef } from "react";

import { movedToAnotherScreen } from "@/client/lib/arrival-focus";

/**
 * 入力のダイアログで、開閉に合わせてフォーカスとフォームを扱う。
 *
 * 開いたら、最初の欄へフォーカスを移す。閉じる動きの途中に開き直したときも同じにする。
 * 閉じる動きの途中に開き直したときは、最初の描画だけ、中身の CSS の transition を止める。
 * 前の開き方の状態(エラーの赤い枠など)から、新しい開き方の色へ動いて見えないようにするため。
 * 閉じる動きが終わったら、フォームを戻し、フォーカスを戻す。
 * 画面を移ったせいで閉じたときは、フォーカスを戻さない。移った先の画面へは、アプリの枠(`useFocusOnNavigation`)が移す。
 *
 * @param open ダイアログが開いているか。
 * @param focusFirst 最初の欄へフォーカスを移す関数。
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
  focusFirst: () => void;
  resetAfterClose: () => void;
  restoreFocus: () => void;
  discardFocusReturn: () => void;
  onRestart?: () => void;
}) {
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  // 開いたときのパス。閉じ終えたときに別の画面へ移っていれば、画面を移ったせいで閉じたとみなす。
  // 開いたダイアログを閉じるのは、画面の移動(枠が閉じるか、画面ごと外れる)か、その画面での操作だけであるため。
  const openedPath = useRef("");
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    openedPath.current = window.location.pathname;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりに最初の欄へ移す。
    if (mounted.current) focusFirst();
    mounted.current = true;
    // 開閉が変わったときだけ動かす。渡される関数は描画のたびに作り直されるので、依存に入れない。
  }, [open]);

  // 開き直したときは、描画の前に、ダイアログに固有の状態を戻す。古い状態が一瞬でも描かれないようにするため。
  // あわせて、エラーを消した欄などの色が動かないよう、中身の transition を止める(index.css の `data-reopening`)。
  // 描画の前に付けるので、最初の描画から、新しい開き方の色で描かれる。
  // requestAnimationFrame は描画の前に呼ばれる。1回目で外すと、色の変化と transition の戻りが同じ描画に入って、色が動く。
  // そこで、最初の描画を終えた後の、2回目で外す。色はもう変わらないので、transition が戻っても動かない。
  // mounted は上の useEffect が立てるので、初めて開いた描画のここでは、まだ false である。
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!open || !mounted.current || content === null) return;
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
      focusFirst();
    },
    onCloseAutoFocus: (event: Event) => {
      // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。戻す先へ自分で移す。
      event.preventDefault();
      // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
      // 捨てた入力も、ここで戻る。
      resetAfterClose();
      onRestart?.();
      // 移った先の画面へは枠が移す。後から戻すと、枠が移した先を上書きしてしまう。
      if (movedToAnotherScreen(openedPath.current, window.location.pathname)) {
        discardFocusReturn();
      } else {
        restoreFocus();
      }
    },
    onExitComplete: () => {
      mounted.current = false;
    },
  };
}
