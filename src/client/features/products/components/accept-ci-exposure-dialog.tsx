import { m } from "motion/react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { useId, useRef } from "react";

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
import type {
  CiChoice,
  CiFinding,
} from "@/client/features/products/api/products-api";
import { CiChoicePicker } from "@/client/features/products/components/ci-choice-picker";
import { CiFindingList } from "@/client/features/products/components/ci-finding-list";
import { CI_ACCEPT_TITLE } from "@/client/features/products/lib/ci-exposure-text";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/**
 * CI の危険を分かったうえで進める前の、確認のダイアログ。本文に、見つかったものと、進め方の選択を置く。
 *
 * 進め方は、開いた時点の選び方(新しく受け入れるときは「ワークフローの変更だけ止める」)で始める。
 * 開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。受け入れを、Enter の押し間違えで選ばないため。
 * 「進める」は、押した時点で閉じる(リポジトリを外す確認と同じ)。
 * 「キャンセル」などで閉じたら、開く前の要素(「分かったうえで進める」か「進め方を変える」)へフォーカスを戻す。
 * 「進める」で閉じたら、戻さずに `onConfirmedClose` を呼ぶ。開く前の要素は、受け入れた後の表示に替わって消えることがあるため。
 */
export function AcceptCiExposureDialog({
  findings,
  choice,
  onChoiceChange,
  dialog,
  onConfirm,
  onConfirmedClose,
}: {
  findings: readonly CiFinding[];
  choice: CiChoice;
  onChoiceChange: (choice: CiChoice) => void;
  dialog: ReturnType<typeof useScreenDialog>;
  onConfirm: () => void;
  onConfirmedClose: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const { open, setOpen, restoreFocus, discardFocusReturn } = dialog;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const choiceLabelId = useId();
  // 「進める」で閉じたか。閉じ終えたときに、フォーカスの移し先を決めるのに使う。
  const confirmed = useRef(false);
  const { markUnmounted, movedSinceOpen, returnFocusAfterClose } =
    useDialogFocusLifecycle({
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
          // 画面を移ったせいで閉じたときは、returnFocusAfterClose が戻す先を捨てる。移った先へは枠が移す。
          if (confirmed.current && !movedSinceOpen()) {
            discardFocusReturn();
            onConfirmedClose();
          } else {
            returnFocusAfterClose();
          }
          confirmed.current = false;
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle className="text-pretty">
            <Phrases text={CI_ACCEPT_TITLE} />
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="mt-1.5 text-pretty">
              <CiFindingList findings={findings} layout="indented" />
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-2">
          <p id={choiceLabelId} className="text-sm font-medium">
            進め方
          </p>
          <CiChoicePicker
            value={choice}
            onChange={onChoiceChange}
            findings={findings}
            labelledBy={choiceLabelId}
          />
        </div>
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
            <Button asChild className={MOTION_BUTTON_TRANSITION}>
              <m.button
                type="button"
                onClick={() => {
                  confirmed.current = true;
                  onConfirm();
                }}
                {...tapMotion(reduceMotion)}
              >
                進める
              </m.button>
            </Button>
          </AlertDialogPrimitive.Action>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
