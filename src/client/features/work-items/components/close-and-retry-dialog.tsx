import { m } from "motion/react";
import { AlertDialog as AlertDialogPrimitive } from "radix-ui";
import { useId, useRef } from "react";

import { FormAlert, SaveButton } from "@/client/components/form-feedback";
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
import { Label } from "@/client/components/ui/label";
import { CloseReasonOptions } from "@/client/features/work-items/components/close-reason-picker";
import { useCloseAndRetryForm } from "@/client/features/work-items/hooks/use-close-and-retry-form";
import {
  CLOSE_REASON_LABEL,
  closeAndRetryText,
} from "@/client/features/work-items/lib/close-and-retry-form";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import {
  HEIGHT_REVEAL,
  MOTION_BUTTON_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";

/**
 * 確認待ちの PR を閉じてやり直す、確認のダイアログ。詳細の画面の「やり直す」から開く。
 *
 * ファクトリーが PR を閉じる、ただ1つの場面なので、同意を求める。形は、ほかの確認のダイアログと同じにする。
 * 開くと「キャンセル」にフォーカスを置く(Radix の AlertDialog の既定)。
 * 「閉じる理由」は必須で、選ぶまで「閉じてやり直す」は押せない(`aria-disabled`)。理由は、選んでいない見た目で始める。
 * 見せた PR の番号を、そのまま送る。開いた後に PR が変わると、サーバーが断る。閉じて読み直し、押し直してもらう。
 * 閉じる操作の間は、「キャンセル」も Esc も受け付けない。要求は取り消せないため。
 * 入力は下書きに残さない。閉じる動きが終わったら、選んだ理由を空に戻す。
 * 成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 押した「やり直す」は、別の操作の組と入れ替わっているので、開く前の要素へは戻さず、今ある操作へフォーカスを移す。
 * 「キャンセル」と Esc で閉じたときは、開く前の要素へ戻す。
 *
 * @param itemId 作業項目の ID。
 * @param prNumber 今の PR の番号。開いたときの値を見せて送る。なければ null で、「閉じてやり直す」は押せない。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 * @param focusActions 状態の操作の、今ある最初のボタンへフォーカスを移す関数。閉じるのに成功して閉じたときに使う。
 */
export function CloseAndRetryDialog({
  itemId,
  prNumber,
  dialog,
  focusActions,
}: {
  itemId: string;
  prNumber: number | null;
  dialog: ReturnType<typeof useScreenDialog>;
  focusActions: () => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const form = useCloseAndRetryForm(itemId, prNumber, open, () =>
    setOpen(false),
  );
  const reduceMotion = usePrefersReducedMotion();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  // 見せる番号は、開いたときの番号である。読み直しで変わっても、確かめた番号と送る番号が食い違わない。
  const text = closeAndRetryText(form.prNumber);
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: () => cancelRef.current?.focus(),
    // 開く前の要素が消えていく間か、もうなければ、閉じるのに成功したときだけ、今ある操作へ移す。
    restoreFocus: () =>
      restoreFocusOr(form.takeFinished() ? focusActions : undefined),
    discardFocusReturn,
  });

  return (
    <AlertDialog
      open={open}
      // 閉じる操作の間は、閉じない。
      onOpenChange={(next) => {
        if (!next && form.saving) return;
        setOpen(next);
      }}
    >
      <AlertDialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          markUnmounted();
          // 閉じる動きが終わってから戻す。動きの途中で戻すと、選んだ理由が消えるちらつきになる。
          form.resetAfterClose();
          returnFocusAfterClose();
        }}
      >
        {/* 見出しから操作までを、中身の格子の行として並べる。 */}
        <form
          noValidate
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void form.submit();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="text-pretty">
              <Phrases text={text.title} />
            </AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              <Phrases text={text.description} />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div>
            <div className="grid gap-2">
              <Label id={labelId}>{CLOSE_REASON_LABEL}</Label>
              <CloseReasonOptions
                value={form.reason}
                onChange={form.choose}
                labelledBy={labelId}
              />
            </div>
            {/* 読み上げに伝える領域は、エラーの前から置く。文の出入りは、高さごと動かす。 */}
            <m.div
              className="overflow-hidden"
              initial={false}
              animate={{ height: form.error === undefined ? 0 : "auto" }}
              transition={HEIGHT_REVEAL}
            >
              <div className="pt-3 text-sm">
                <FormAlert message={form.error} failures={form.failures} />
              </div>
            </m.div>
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
                  aria-disabled={form.saving || undefined}
                  {...tapMotion(reduceMotion)}
                >
                  キャンセル
                </m.button>
              </Button>
            </AlertDialogPrimitive.Cancel>
            <SaveButton
              label="閉じてやり直す"
              pendingText="処理中"
              saving={form.saving}
              pending={form.pending}
              showShortcut={false}
              disabled={form.reason === null || form.prNumber === null}
            />
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
