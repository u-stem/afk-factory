import { m } from "motion/react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { type ReactNode, type RefObject, useRef, useState } from "react";

import { ArrivalGuard } from "@/client/components/arrival-guard";
import { BottomSheet, SheetActions } from "@/client/components/bottom-sheet";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { WrappedText } from "@/client/components/wrapped-text";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";

/** 確かめのダイアログの、実行のボタン。押した後に閉じるのは、使う側が決める。 */
export function ConfirmButton({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button asChild variant="destructive" className={MOTION_BUTTON_TRANSITION}>
      <m.button type="button" onClick={onPress} {...tapMotion(reduceMotion)}>
        {label}
      </m.button>
    </Button>
  );
}

/**
 * 元に戻しにくい操作の前に、同意を求めるダイアログ。
 *
 * 広い幅では、画面の中央に出す。スマホの幅では、下から出る面にし、実行のボタンを上、「キャンセル」を下に置く。
 * 開いたときのフォーカスは、広い幅では「キャンセル」に、下から出る面では面そのものに置く。実行を、Enter の押し間違えで選ばないため。
 * 下から出る面は、下へ払う、外側を押す、×を押す、のどれでも、実行せずに閉じる。
 * どちらの形でも、現れてすぐのポインターの押下は受け付けない(`ArrivalGuard`)。開くボタンを2度押した指の下に、実行のボタンが来ることがあるため。
 * 開いている間は、幅が変わっても(スマホを横に倒すなど)形を替えない。替えると作り直しになり、選んだものが消えるため。
 *
 * @param cancelRef 「キャンセル」のボタン。開き直したときに、使う側がフォーカスを移すのに使う。
 * @param action 実行のボタン。`ConfirmButton` か、送るボタン(`SaveButton`)を渡す。
 * @param busy 実行の途中か。その間は、どの方法でも閉じない。
 * @param onSubmit 送るボタンを渡したときに、送る関数。
 * @param onClosed 閉じる動きが終わったときに呼ぶ。フォーカスを移すのも、呼ばれた側が行う。
 * @param children 説明とボタンの間に置くもの。下から出る面に描くときは true を渡す。
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  cancelRef,
  action,
  busy = false,
  onSubmit,
  onClosed,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  cancelRef?: RefObject<HTMLButtonElement | null>;
  action: ReactNode;
  busy?: boolean;
  onSubmit?: () => void;
  onClosed: () => void;
  children?: (asSheet: boolean) => ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const phoneWidth = usePhoneWidth();
  const [asSheet, setAsSheet] = useState(phoneWidth);
  if (!open && asSheet !== phoneWidth) setAsSheet(phoneWidth);
  const ownCancelRef = useRef<HTMLButtonElement>(null);
  const cancel = cancelRef ?? ownCancelRef;
  const changeOpen = (next: boolean) => {
    if (!next && busy) return;
    onOpenChange(next);
  };
  const cancelButton = {
    ref: cancel,
    type: "button",
    "aria-disabled": busy || undefined,
    ...tapMotion(reduceMotion),
  } as const;
  const inForm = (content: ReactNode) => (
    // 見出しから操作までを、中身の格子の行として並べる。
    <form
      noValidate
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      {content}
    </form>
  );

  if (asSheet)
    return (
      <BottomSheet
        role="alertdialog"
        open={open}
        onOpenChange={changeOpen}
        title={title}
        description={description}
        onClosed={onClosed}
      >
        {inForm(
          <>
            {children?.(true)}
            <SheetActions>
              {action}
              <Button
                asChild
                variant="secondary"
                className={MOTION_BUTTON_TRANSITION}
              >
                <m.button {...cancelButton} onClick={() => changeOpen(false)}>
                  キャンセル
                </m.button>
              </Button>
            </SheetActions>
          </>,
        )}
      </BottomSheet>
    );
  return (
    <AlertDialog open={open} onOpenChange={changeOpen}>
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
      >
        {inForm(
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="text-pretty">
                <WrappedText text={title} />
              </AlertDialogTitle>
              <AlertDialogDescription className="text-pretty">
                <WrappedText text={description} />
              </AlertDialogDescription>
            </AlertDialogHeader>
            {children?.(false)}
            <AlertDialogFooter>
              <ArrivalGuard>
                <AlertDialogPrimitive.Cancel asChild>
                  <Button
                    asChild
                    variant="outline"
                    className={MOTION_BUTTON_TRANSITION}
                  >
                    <m.button {...cancelButton}>キャンセル</m.button>
                  </Button>
                </AlertDialogPrimitive.Cancel>
                {action}
              </ArrivalGuard>
            </AlertDialogFooter>
          </>,
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
