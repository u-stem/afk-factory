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
import { WITHDRAW_GITHUB_CONFIRMATION } from "@/shared/request-entry-text";

/**
 * GitHub のコメントを含む、並んでいる修正依頼を取り消す前の、確認のダイアログ。詳細の画面の「依頼の取り消し」から開く。
 *
 * 取り消したコメントは、もう受け取らない(受け取り記録に残る)ので、打った依頼のように、すぐには取り消さない。
 * 打った中身だけの依頼は、確認を出さない。もう一度出せるため。
 * 開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。取り消す操作を、Enter の押し間違えで選ばないため。
 * 「取り消す」を押すと、確認を閉じて、取り消しを始める。押した「依頼の取り消し」は、別の操作と入れ替わるので、開く前の要素へは戻さず、今ある操作へフォーカスを移す。
 * 「キャンセル」と Esc で閉じたときは、開く前の要素へ戻す。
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
  const reduceMotion = usePrefersReducedMotion();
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
            <Phrases text={WITHDRAW_GITHUB_CONFIRMATION.title} />
          </AlertDialogTitle>
          <AlertDialogDescription className="text-pretty">
            <Phrases text={WITHDRAW_GITHUB_CONFIRMATION.description} />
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
                  onConfirm();
                }}
                {...tapMotion(reduceMotion)}
              >
                {WITHDRAW_GITHUB_CONFIRMATION.confirm}
              </m.button>
            </Button>
          </AlertDialogPrimitive.Action>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
