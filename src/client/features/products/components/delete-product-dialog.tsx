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
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * プロダクトを消す前の確認のダイアログ。属する作業項目があるときだけ、設定の画面が開く。
 *
 * 開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。消す操作を、Enter の押し間違えで選ばないため。
 * 閉じる途中に開き直したときと、開いたまま ⌘K から開くよう求められたときも、「キャンセル」へ移す。
 * 「キャンセル」と Esc では、開く前の要素へフォーカスを戻す。閉じる途中に画面を移っていれば、戻さない。
 * 「削除」では、閉じる動きが終わってから消す。消すと画面を移るので、閉じる途中に移ると、ダイアログが動きの途中で消えるため。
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
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: focusCancel,
    restoreFocus,
    discardFocusReturn,
  });
  // 開いたまま ⌘K の「このプロダクトを削除」を選ばれたときは、パレットが閉じた後に、「キャンセル」へ移す。
  useFocusOnOpenRequest(focusRequests, focusCancel);
  // 「削除」が押されたか。閉じる動きが終わるまで覚えておく。
  const confirmed = useRef(false);
  // 閉じる動きの途中に開き直したら、前の開き方の「削除」を取り消す。開き直した後に「キャンセル」で閉じても、消さないため。
  useLayoutEffect(() => {
    if (open) confirmed.current = false;
  }, [open]);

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
          // 「…」へ一度戻すと、移る前にフォーカスの枠が一瞬点くので、戻さない。
          discardFocusReturn();
          void onConfirm();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Phrases text={deleteConfirmationTitle(product.name)} />
          </AlertDialogTitle>
          <AlertDialogDescription>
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
                削除
              </m.button>
            </Button>
          </AlertDialogPrimitive.Action>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
