import { useRef } from "react";

import {
  ConfirmButton,
  ConfirmDialog,
} from "@/client/components/confirm-dialog";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { WITHDRAW_GITHUB_CONFIRMATION } from "@/shared/request-entry-text";

/**
 * GitHub のコメントを含む、並んでいる修正依頼を取り消す前の、確認のダイアログ。詳細の画面の「依頼の取り消し」から開く。
 *
 * 取り消したコメントは、もう受け取らない(受け取り記録に残る)ので、打った依頼のように、すぐには取り消さない。
 * 打った中身だけの依頼は、確認を出さない。もう一度出せるため。
 * 形と、開いたときのフォーカスは `ConfirmDialog` が決める。
 * 「取り消す」を押すと、確認を閉じて、取り消しを始める。押した「依頼の取り消し」は、別の操作と入れ替わるので、開く前の要素へは戻さず、今ある操作へフォーカスを移す。
 * 実行せずに閉じたときは、開く前の要素へ戻す。
 *
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 * @param onConfirm 「取り消す」を押したときに呼ぶ。取り消しの操作を始める関数。
 * @param focusActions 状態の操作の、今ある最初のボタンへフォーカスを移す関数。取り消したときに使う。
 */
export function WithdrawChangeRequestDialog({
  dialog,
  onConfirm,
  focusActions,
}: {
  dialog: ReturnType<typeof useScreenDialog>;
  onConfirm: () => void;
  focusActions: () => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmed = useRef(false);
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: () => cancelRef.current?.focus(),
    // 取り消したときだけ、今ある操作へ移す。開く前の要素へ戻すと、消えていくボタンへ移ってしまうため。
    restoreFocus: () => {
      const moved = confirmed.current;
      confirmed.current = false;
      restoreFocusOr(moved ? focusActions : undefined);
    },
    discardFocusReturn,
  });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title={WITHDRAW_GITHUB_CONFIRMATION.title}
      description={WITHDRAW_GITHUB_CONFIRMATION.description}
      cancelRef={cancelRef}
      action={
        <ConfirmButton
          label={WITHDRAW_GITHUB_CONFIRMATION.confirm}
          onPress={() => {
            confirmed.current = true;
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
