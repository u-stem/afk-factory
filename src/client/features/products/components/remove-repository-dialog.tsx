import { useRef } from "react";

import {
  ConfirmButton,
  ConfirmDialog,
} from "@/client/components/confirm-dialog";
import {
  removeRepositoryConfirmationMessage,
  removeRepositoryConfirmationTitle,
} from "@/client/features/products/lib/product-messages";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";

/**
 * 着手待ち、失敗、マージ後の CI 待ちのタスクが使うリポジトリを外す前の、確認のダイアログ。サーバーが確かめを求めたときだけ開く。
 *
 * 形と、開いたときのフォーカスは `ConfirmDialog` が決める。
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
      title={removeRepositoryConfirmationTitle(confirmation.fullName)}
      description={removeRepositoryConfirmationMessage(
        confirmation.workItemCount,
      )}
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
