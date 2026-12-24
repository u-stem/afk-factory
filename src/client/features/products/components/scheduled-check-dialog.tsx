import { type ReactNode, useId } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import { Switch } from "@/client/components/ui/switch";
import type { ScheduledCheckRow } from "@/client/features/products/api/products-api";
import { ScheduledCheckText } from "@/client/features/products/components/scheduled-check-command";
import { useScheduledCheckForm } from "@/client/features/products/hooks/use-scheduled-check-form";
import {
  CADENCE_OPTIONS,
  scheduledCheckSubject,
} from "@/client/features/products/lib/scheduled-check-form";
import { useCommandPalette } from "@/client/hooks/use-command-palette";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { isSaveShortcut } from "@/client/lib/keyboard";
import { isApplePlatform } from "@/client/lib/shortcut";
import { WEEKDAY_NAMES } from "@/shared/scheduled-check-text";

const WEEKDAY_OPTIONS = WEEKDAY_NAMES.map((name, index) => ({
  value: String(index),
  label: `${name}曜日`,
}));
const MONTH_DAY_OPTIONS = Array.from({ length: 31 }, (_, index) => ({
  value: String(index + 1),
  label: `${index + 1}日`,
}));

// 名前と説明の右に置く、スイッチ1つ。値は、ダイアログの「保存」でまとめて送る。
function SwitchField({
  title,
  description,
  checked,
  onChange,
  switchRef,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  switchRef?: React.Ref<HTMLButtonElement>;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor={id}>{title}</Label>
        <p
          id={`${id}-description`}
          className="mt-1.5 text-[13px] text-pretty text-muted-foreground"
        >
          <Phrases text={description} />
        </p>
      </div>
      <Switch
        id={id}
        ref={switchRef}
        checked={checked}
        onCheckedChange={onChange}
        aria-describedby={`${id}-description`}
      />
    </div>
  );
}

// 名前の付いた選択欄。
function SelectField({
  label,
  value,
  options,
  onChoose,
}: {
  label: string;
  value: string;
  options: readonly { readonly value: string; readonly label: string }[];
  onChoose: (value: string) => void;
}) {
  const id = useId();
  return (
    <FieldBox id={id} label={label}>
      <Select value={value} onValueChange={onChoose}>
        <SelectTrigger id={id} className="w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldBox>
  );
}

function FieldBox({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/**
 * 定期の確認の流し方を決めるダイアログ。プロダクトの設定の画面の「定期の確認」の行の「設定」か「変更」から開く。
 *
 * コマンドと頼みは、設定のファイルにあるので、読むだけで出す。保存すると、見せているコマンドを認めたことになる。
 * 流すか、間隔、曜日か日、時刻、gh のログインを渡すかを決める。流すことと、渡すことは、初めは切である。
 * ⌘ + Enter(Apple 以外は Ctrl + Enter)で保存する。
 * 行の中ではなく、節に1つ置く。開いている間に行が替わるか消えても、入力と、断られた理由を残すため。
 */
export function ScheduledCheckDialog({
  productId,
  row,
  dialog,
  onFocusLost,
}: {
  productId: string;
  /** 開いたときの行。 */
  row: ScheduledCheckRow;
  dialog: ReturnType<typeof useScreenDialog>;
  /** 閉じたときに、開いたボタンがもうなければ、フォーカスを移す。 */
  onFocusLost: () => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const form = useScheduledCheckForm({
    open,
    productId,
    row,
    close: () => setOpen(false),
    restoreFocus: () => restoreFocusOr(onFocusLost),
    discardFocusReturn,
  });
  const { open: paletteOpen } = useCommandPalette();
  const id = useId();
  const timeId = `${id}-time`;
  const timeErrorId = `${id}-time-error`;
  const timeError = form.errors.fields.time;
  const { draft, update } = form;

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="定期の確認の設定"
      description={<Phrases text={scheduledCheckSubject(row)} />}
      {...form.dialogProps}
      onSubmit={() => {
        void form.save();
      }}
      onKeyDown={(event) => {
        const apple = isApplePlatform(navigator.userAgent);
        if (!isSaveShortcut(event.nativeEvent, apple, paletteOpen)) return;
        event.preventDefault();
        void form.save();
      }}
      footer={
        <>
          <FooterMessageRow
            key={form.session}
            visible={form.errors.form !== undefined}
          >
            <FormAlert message={form.errors.form} failures={form.failures} />
          </FooterMessageRow>
          <div className="ml-auto flex shrink-0 items-center">
            <SaveButton
              label="保存"
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <dl className="grid gap-3">
        <ScheduledCheckText
          label="コマンド"
          text={form.shown?.run ?? ""}
          mono
        />
        <ScheduledCheckText
          label="問題があったときの頼み"
          text={form.shown?.prompt ?? ""}
        />
      </dl>
      <SwitchField
        title="流す"
        description="保存すると、上のコマンドを、あなたの Mac の上で流してよいと認めたことになります。"
        checked={draft.enabled}
        onChange={(enabled) => update({ enabled })}
        switchRef={form.firstRef}
      />
      <div>
        <div className="flex flex-wrap gap-x-4 gap-y-3">
          <SelectField
            label="間隔"
            value={draft.cadence}
            options={CADENCE_OPTIONS}
            onChoose={(value) => {
              const chosen = CADENCE_OPTIONS.find(
                (option) => option.value === value,
              );
              if (chosen !== undefined) update({ cadence: chosen.value });
            }}
          />
          {draft.cadence === "weekly" && (
            <SelectField
              label="曜日"
              value={String(draft.weekday)}
              options={WEEKDAY_OPTIONS}
              onChoose={(value) => update({ weekday: Number(value) })}
            />
          )}
          {draft.cadence === "monthly" && (
            <SelectField
              label="日"
              value={String(draft.monthDay)}
              options={MONTH_DAY_OPTIONS}
              onChoose={(value) => update({ monthDay: Number(value) })}
            />
          )}
          <FieldBox id={timeId} label="時刻">
            <Input
              id={timeId}
              ref={form.timeRef}
              type="time"
              value={draft.time}
              onChange={(event) => update({ time: event.target.value })}
              aria-invalid={timeError !== undefined || undefined}
              aria-describedby={
                timeError === undefined ? undefined : timeErrorId
              }
              className="w-28 tabular-nums [&::-webkit-calendar-picker-indicator]:hidden"
            />
          </FieldBox>
        </div>
        <FieldError key={form.session} id={timeErrorId} message={timeError} />
        {draft.cadence === "monthly" && draft.monthDay > 28 && (
          <p className="pt-2 text-[13px] text-pretty text-muted-foreground">
            <Phrases text="その日がない月は、月末に流します。" />
          </p>
        )}
      </div>
      <SwitchField
        title="gh のログインを渡す"
        description="コマンドが、あなたのログインで GitHub を使えるようになります。コマンドが動かす依存のコードにも届くので、要るときだけ入れてください。"
        checked={draft.passGhLogin}
        onChange={(passGhLogin) => update({ passGhLogin })}
      />
    </FormDialog>
  );
}
