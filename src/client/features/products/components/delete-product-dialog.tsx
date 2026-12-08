import { m } from "motion/react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { useLayoutEffect, useRef } from "react";

import { Phrases } from "@/client/components/phrases";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import {
  deleteConfirmationTitle,
  unassignedWorkItemsMessage,
} from "@/client/features/products/lib/product-messages";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { useFocusOnOpenRequest } from "@/client/hooks/use-focus-on-open-request";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { isFocusLost } from "@/client/lib/main-content";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * プロダクトを消す前の確認のダイアログ。属する作業項目があるときだけ、プロダクトのページか、その設定の画面が開く。
 *
 * 開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。消す操作を、Enter の押し間違えで選ばないため。
 * 閉じる途中に開き直したときと、開いたまま ⌘K から開くよう求められたときも、「キャンセル」へ移す。
 * 「キャンセル」と Esc では、開く前の要素へフォーカスを戻す。閉じる途中に画面を移っていれば、戻さない。
 * 「削除する」では、閉じる動きが終わってから消す。消すと画面を移るので、閉じる途中に移ると、ダイアログが動きの途中で消えるため。
 * 消せずにこの画面に残ったときは、フォーカスが行き場を失っていれば、開く前の要素へ戻す。
 * 消した後も、トーストの「元に戻す」で戻せる。
 */
export function DeleteProductDialog({
  product,
  dialog,
  onConfirm,
}: {
  product: { readonly name: string; readonly workItemCount: number };
  dialog: ReturnType<typeof useScreenDialog>;
  onConfirm: () => Promise<void>;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const { open, setOpen, restoreFocus, discardFocusReturn, focusRequests } =
    dialog;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const focusCancel = () => cancelRef.current?.focus();
  const { markUnmounted, movedSinceOpen, returnFocusAfterClose } =
    useDialogFocusLifecycle({
      open,
      focusFirst: focusCancel,
      restoreFocus,
      discardFocusReturn,
    });
  // 開いたまま ⌘K の「このプロダクトを削除」を選ばれたときは、パレットが閉じた後に、「キャンセル」へ移す。
  useFocusOnOpenRequest(focusRequests, () => cancelRef.current, focusCancel);
  // 「削除する」が押されたか。閉じる動きが終わるまで覚えておく。
  const confirmed = useRef(false);
  // 今開いているか。消し終えるのを待った後に、その間に開き直したかを確かめるため。
  const openNow = useRef(open);
  useLayoutEffect(() => {
    openNow.current = open;
    // 閉じる動きの途中に開き直したら、前の開き方の「削除する」を取り消す。開き直した後に「キャンセル」で閉じても、消さないため。
    if (open) confirmed.current = false;
  }, [open]);

  const deleteAfterClose = async () => {
    await onConfirm();
    // 待つ間に開き直していれば、戻す先は開き直したダイアログのものなので、触らない。
    if (openNow.current) return;
    // 消せずにこの画面に残り、フォーカスが行き場を失っていれば、開く前の要素(設定の画面の「削除」)へ戻す(なければ見出しへ)。
    // 消せていれば、作業項目の一覧へ移っているので、戻す先を捨てる。
    if (!movedSinceOpen() && isFocusLost(document.activeElement)) {
      restoreFocus();
      return;
    }
    discardFocusReturn();
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          markUnmounted();
          if (!confirmed.current) {
            returnFocusAfterClose();
            return;
          }
          confirmed.current = false;
          // 消すと作業項目の一覧へ移り、移った先の見出しへ枠がフォーカスを移す(useFocusOnNavigation)。
          // 開く前の要素(設定の画面の「削除」)へ一度戻すと、移る前にフォーカスの枠が一瞬点くので、消し終えるまで戻さない。
          void deleteAfterClose();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-pretty">
            <Phrases text={deleteConfirmationTitle(product.name)} />
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            <Phrases text={unassignedWorkItemsMessage(product.workItemCount)} />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogPrimitive.Cancel asChild>
            <Button
              asChild
              variant="outline"
              className={MOTION_BUTTON_TRANSITION}
            >
              <m.button
                ref={cancelRef}
                type="button"
                {...tapMotion(reduceMotion)}
              >
                キャンセル
              </m.button>
            </Button>
          </AlertDialogPrimitive.Cancel>
          <AlertDialogPrimitive.Action asChild>
            <Button
              asChild
              variant="destructive"
              className={MOTION_BUTTON_TRANSITION}
            >
              <m.button
                type="button"
                onClick={() => {
                  confirmed.current = true;
                }}
                {...tapMotion(reduceMotion)}
              >
                削除する
              </m.button>
            </Button>
          </AlertDialogPrimitive.Action>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
