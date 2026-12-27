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
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * 登録したスマホを外す前の、確認のダイアログ。
 *
 * 外すと元に戻せず、もう一度使うには登録し直すので、確かめる。開くと「キャンセル」にフォーカスを置く。
 *
 * @param name 外すスマホの名前。
 */
export function RemovePhoneDialog({
  name,
  dialog,
  onConfirm,
}: {
  name: string;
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
            <Phrases text={`「${name}」を外しますか？`} />
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            <Phrases text="すぐに使えなくなります。もう一度使うには、登録し直します。" />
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
