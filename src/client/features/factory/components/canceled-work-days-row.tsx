import { useId, useRef, useState } from "react";

import {
  ConfirmButton,
  ConfirmDialog,
} from "@/client/components/confirm-dialog";
import { SettingRow } from "@/client/components/setting-row";
import { notifyError } from "@/client/components/toaster";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { useFactoryChoice } from "@/client/features/factory/hooks/use-factory-choice";
import {
  CANCELED_WORK_DAYS_OPTIONS,
  type CanceledWorkDaysChoice,
  countExpiredWork,
  parseCanceledWorkDays,
} from "@/client/features/factory/lib/canceled-work-days";
import { useDialogFocusLifecycle } from "@/client/hooks/use-dialog-focus-lifecycle";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";

const FAILURE_MESSAGE =
  "中止した作業を残す期間を変えられませんでした。もう一度試してください。";

/** 確認を待っている、選んだ日数と、消える作業のフォルダの数。 */
type Pending = {
  readonly days: CanceledWorkDaysChoice;
  readonly count: number;
};

/**
 * 「中止した作業を残す期間」の行。選択欄で選び、選んだらすぐ保存する(`useFactoryChoice`)。
 *
 * 短くして、すぐに消える作業のフォルダがあるときだけ、保存の前に確かめる。消すと、元に戻せないため。
 *
 * @param current ルートの loader が読んだ、今の値。
 * @param readCanceledAt 作業のフォルダを残している、中止の時刻(ISO 8601)を読む関数。読めなければ null。
 */
export function CanceledWorkDaysRow({
  current,
  readCanceledAt,
}: {
  current: CanceledWorkDaysChoice;
  readCanceledAt: () => Promise<readonly string[] | null>;
}) {
  const titleId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // 閉じる動きの間も、ダイアログの文を変えないため、閉じた後も持ち続ける。
  const [pending, setPending] = useState<Pending>();
  const { open, setOpen, restoreFocusOr, discardFocusReturn } =
    useScreenDialog();
  const days = useFactoryChoice(current, FAILURE_MESSAGE, (next) => ({
    canceledWorkDays: next,
  }));
  const { markUnmounted, returnFocusAfterClose } = useDialogFocusLifecycle({
    open,
    focusFirst: () => cancelRef.current?.focus(),
    // 開いたときのフォーカスは、もうない選択肢の行にある。選択欄へ戻す。
    restoreFocus: () => restoreFocusOr(() => triggerRef.current?.focus()),
    discardFocusReturn,
  });

  // 読む間に選び直したら、前に選んだ分は捨てる。
  const choices = useRef(0);
  const choose = async (next: CanceledWorkDaysChoice) => {
    choices.current += 1;
    const choice = choices.current;
    if (next < days.value) {
      // 選んだ時に読む。画面が前に読んだ一覧には、もう片付いた作業が残り、後で中止した作業がないため。
      const canceledAt = await readCanceledAt();
      if (choice !== choices.current) return;
      // 消える数が分からないまま、消さない。
      if (canceledAt === null) {
        notifyError(FAILURE_MESSAGE);
        return;
      }
      const count = countExpiredWork(canceledAt, next, Date.now());
      if (count > 0) {
        setPending({ days: next, count });
        setOpen(true);
        return;
      }
    }
    await days.setValue(next);
  };

  return (
    <SettingRow
      labelId={titleId}
      title="中止した作業を残す期間"
      description="過ぎると作業のフォルダを削除し、中止を元に戻せなくなります。"
    >
      <Select
        value={String(days.value)}
        onValueChange={(next) => {
          const choice = parseCanceledWorkDays(next);
          if (choice !== undefined) void choose(choice);
        }}
      >
        <SelectTrigger
          ref={triggerRef}
          aria-labelledby={titleId}
          className="w-full @xl:w-52"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CANCELED_WORK_DAYS_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={String(option.value)}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {pending !== undefined && (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title={`中止した作業のフォルダを${pending.count}件削除しますか？`}
          description="元に戻せません。タスクと作業ログは残ります。"
          cancelRef={cancelRef}
          action={
            <ConfirmButton
              label="削除する"
              onPress={() => {
                void days.setValue(pending.days);
                setOpen(false);
              }}
            />
          }
          onClosed={() => {
            markUnmounted();
            returnFocusAfterClose();
          }}
        />
      )}
    </SettingRow>
  );
}
