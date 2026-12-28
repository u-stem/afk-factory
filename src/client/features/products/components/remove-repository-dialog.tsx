import { m } from "motion/react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { useRef } from "react";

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
  removeRepositoryConfirmationMessage,
  removeRepositoryConfirmationTitle,
} from "@/client/features/products/lib/product-messages";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * 着手待ち、失敗、マージ後の CI 待ちのタスクが使うリポジトリを外す前の、確認のダイアログ。サーバーが確かめを求めたときだけ開く。
 *
 * 開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。外す操作を、Enter の押し間違えで選ばないため。
 * 閉じたら、開く前の要素(多くは登録の欄)へフォーカスを戻す。外した後も、トーストの「元に戻す」で戻せる。
 */
export function RemoveRepositoryDialog({
  confirmation,
  dialog,
  onConfirm,
}: {
  confirmation: { readonly fullName: string; readonly workItemCount: number };
  dialog: ReturnType<typeof useScreenDialog>;
  onConfirm: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const { open, setOpen, restoreFocus, discardFocusReturn } = dialog;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: () => cancelRef.current?.focus(),
    restoreFocus,
    discardFocusReturn,
  });

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          markUnmounted();
          returnFocusAfterClose();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-pretty">
            <Phrases
              text={removeRepositoryConfirmationTitle(confirmation.fullName)}
            />
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            <Phrases
              text={removeRepositoryConfirmationMessage(
                confirmation.workItemCount,
              )}
            />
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
                onClick={onConfirm}
                {...tapMotion(reduceMotion)}
              >
                外す
              </m.button>
            </Button>
          </AlertDialogPrimitive.Action>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
