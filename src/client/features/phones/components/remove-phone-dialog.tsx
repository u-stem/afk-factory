import { useRef } from "react";

import {
  ConfirmButton,
  ConfirmDialog,
} from "@/client/components/confirm-dialog";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";

/**
 * 登録したデバイスを外す前の、確認のダイアログ。
 *
 * 外すと元に戻せず、もう一度使うには登録し直すので、確かめる。形と、開いたときのフォーカスは `ConfirmDialog` が決める。
 *
 * @param name 外すデバイスの名前。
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
  const { open, setOpen, restoreFocus, discardFocusReturn } = dialog;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: () => cancelRef.current?.focus(),
    restoreFocus,
    discardFocusReturn,
  });
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title={`「${name}」を外しますか？`}
      description="すぐに使えなくなります。もう一度使うには、登録し直します。"
      cancelRef={cancelRef}
      action={
        <ConfirmButton
          label="外す"
          onPress={() => {
            onConfirm();
            setOpen(false);
          }}
        />
      }
      onClosed={() => {
        markUnmounted();
        returnFocusAfterClose();
      }}
    />
  );
}
