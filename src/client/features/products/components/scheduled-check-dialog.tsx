import { type ReactNode, type Ref, useId } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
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
import { WrappedText } from "@/client/components/wrapped-text";
import type { ProductScheduledCheckRow } from "@/client/features/products/api/products-api";
import { CommandText } from "@/client/features/products/components/scheduled-check-command";
import { UnclearCommandNote } from "@/client/features/products/components/unclear-command-note";
import { useScheduledCheckForm } from "@/client/features/products/hooks/use-scheduled-check-form";
import {
  CADENCE_OPTIONS,
  isScheduledCheckDraftChanged,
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
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <Label htmlFor={id}>{title}</Label>
        <p
          id={`${id}-description`}
          className="mt-1.5 text-note text-pretty text-muted-foreground"
        >
          <WrappedText text={description} />
        </p>
      </div>
      <Switch
        id={id}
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
  triggerRef,
}: {
  label: string;
  value: string;
  options: readonly { readonly value: string; readonly label: string }[];
  onChoose: (value: string) => void;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  const id = useId();
  return (
    <FieldBox id={id} label={label}>
      <Select value={value} onValueChange={onChoose}>
        <SelectTrigger id={id} ref={triggerRef} className="w-28">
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
 * 点検の設定の窓。詳細の「設定する」か「設定」から開く。
 *
 * コマンドは設定ファイルにあるので、読むだけで出す。保存すると、見せているコマンドを承認したことになる。
 * 初めて設定するときは、承認することと有効になることを、ボタンの文で伝える。
 * 決めるのは、頻度、曜日か日、時刻、GitHub の認証情報を渡すかである。初めは渡さない。
 * ⌘ + Enter(Apple 以外は Ctrl + Enter)で保存する。
 * 開いている間に点検の状態が替わっても、入力と、断られた理由を残す。
 */
export function ScheduledCheckDialog({
  row,
  dialog,
  onFocusLost,
}: {
  /** 開いたときの点検。 */
  row: ProductScheduledCheckRow & { readonly name: string };
  dialog: ReturnType<typeof useScreenDialog>;
  /** 閉じたときに、開いたボタンがもうなければ、フォーカスを移す。 */
  onFocusLost: () => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const form = useScheduledCheckForm({
    open,
    productId: row.product.id,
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
      title="点検の設定"
      description={<WrappedText text={row.name} />}
      {...form.dialogProps}
      losesInput={isScheduledCheckDraftChanged(draft, row.setting)}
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
              label={row.setting === null ? "承認して有効にする" : "保存"}
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      <div>
        <p id={`${id}-command`} className="mb-2 text-sm font-medium">
          実行するコマンド
        </p>
        <CommandText
          text={form.shown?.run ?? ""}
          labelledBy={`${id}-command`}
        />
        <UnclearCommandNote
          command={form.shown?.run ?? ""}
          setting={row.setting}
        />
        <p className="mt-2 text-note text-pretty text-muted-foreground">
          <WrappedText text="このコマンドをこの Mac で定期的に実行します。内容を確認してください。" />
        </p>
      </div>
      <div>
        <div className="flex flex-wrap gap-x-4 gap-y-3">
          <SelectField
            label="頻度"
            value={draft.cadence}
            triggerRef={form.firstRef}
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
          <p className="pt-2 text-note text-pretty text-muted-foreground">
            <WrappedText text="その日がない月は月末に実行します。" />
          </p>
        )}
      </div>
      <SwitchField
        title="GitHub の認証情報を渡す"
        description="コマンドからあなたのアカウントで GitHub を使えるようになります。依存パッケージのコードにも渡るので、必要なときだけ有効にしてください。"
        checked={draft.passGhLogin}
        onChange={(passGhLogin) => update({ passGhLogin })}
      />
    </FormDialog>
  );
}
