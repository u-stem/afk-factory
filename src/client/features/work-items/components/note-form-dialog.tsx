import { Trash2Icon } from "lucide-react";
import { m } from "motion/react";
import { type ChangeEvent, type ReactNode, useId } from "react";

import { DiscardButton } from "@/client/components/discard-button";
import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { MoreActionsMenu } from "@/client/components/more-actions-menu";
import { Phrases } from "@/client/components/phrases";
import { PlainTextarea } from "@/client/components/plain-textarea";
import { Label } from "@/client/components/ui/label";
import { Textarea } from "@/client/components/ui/textarea";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import type { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { HEIGHT_REVEAL } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 送る操作の状態。フォームのフック(`useChangeRequestForm` など)が返す値を、そのまま渡せる。 */
type NoteForm = {
  readonly textarea: (element: HTMLTextAreaElement | null) => void;
  readonly blank: boolean;
  readonly failures: number;
  readonly session: number;
  readonly saving: boolean;
  readonly pending: boolean;
  readonly submit: () => Promise<void>;
};

// 欄の下のエラーの場所を空けておくときの、エラーの箱と欄のクラス。欄へ移るときに、エラーの場所まで流す。
const ERROR_IN_VIEW = { error: "min-h-8", field: "scroll-mb-14" };
const NO_SPACING = { error: undefined, field: undefined };

/**
 * 1つの欄に文を書いて送る、ダイアログの枠。修正依頼・質問、要件か設計のやり直し、画面のモックアップの直しが使う。
 *
 * スマホの幅では、タスクの追加と同じ、書くことだけに使う画面にする。送る操作を上の帯に置き、欄は枠を付けずに、残りの高さを使う。
 * 「破棄」は、上の帯の「…」に入れる。
 *
 * @param field 書く欄。`label` は欄の名前で、スマホの幅では読み上げだけに残す。
 * @param submit 送るボタンの文と、押せない見た目にするか。
 * @param formError 欄に結べないエラー。
 * @param onDiscard 書いた内容を捨てる関数。下書きを残さないフォームでは省く。
 * @param notice 欄の上に添える知らせ。
 * @param keepsErrorInView 欄の下のエラーの場所を、いつも空けておくか。欄の上に、背の高いものを置くダイアログで使う。
 */
export function NoteFormDialog({
  open,
  onOpenChange,
  title,
  description,
  dialogProps,
  form,
  field,
  submit,
  formError,
  onDiscard,
  notice,
  keepsErrorInView = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  dialogProps: ReturnType<typeof useFormDialogLifecycle>;
  form: NoteForm;
  field: {
    readonly label: string;
    readonly placeholder: string;
    readonly value: string;
    readonly onChange: (value: string) => void;
    readonly error: string | undefined;
  };
  submit: {
    readonly label: string;
    readonly pendingText: string;
    readonly disabled: boolean;
  };
  formError: string | undefined;
  onDiscard?: () => void;
  notice?: ReactNode;
  keepsErrorInView?: boolean;
}) {
  const onPhone = usePhoneWidth();
  const send = () => void form.submit();
  const handleKeyDown = useFormShortcuts(undefined, send);
  const id = useId();
  const fieldId = `${id}-field`;
  const errorId = `${id}-field-error`;
  const { session } = form;
  const alert = <FormAlert message={formError} failures={form.failures} />;
  const saveButton = {
    label: submit.label,
    pendingText: submit.pendingText,
    saving: form.saving,
    pending: form.pending,
  };
  const textarea = {
    id: fieldId,
    ref: form.textarea,
    value: field.value,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) =>
      field.onChange(event.target.value),
    placeholder: field.placeholder,
    "aria-invalid": field.error !== undefined || undefined,
    "aria-describedby": field.error === undefined ? undefined : errorId,
  };

  const spacing = keepsErrorInView ? ERROR_IN_VIEW : NO_SPACING;
  // 欄の上が長いと、欄の下が枠の外に隠れうる。エラーの場所を先に空け、欄へ移るときに、その場所まで流す。
  const error = (
    <div className={spacing.error}>
      <FieldError key={session} id={errorId} message={field.error} />
    </div>
  );

  // 幅が変わっても枠を作り直さないよう、枠は1つだけ置き、渡すものを替える。
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      // 説明は、文節の切れ目でだけ改行する。
      description={<Phrases text={description} />}
      {...dialogProps}
      // 下書きか、画面のメモリに残る。
      losesInput={false}
      onSubmit={send}
      onKeyDown={handleKeyDown}
      composer={
        onPhone
          ? {
              showsDescription: true,
              actions: (
                <>
                  {/* 送る途中は、捨てられない。 */}
                  {onDiscard !== undefined && !form.blank && !form.saving && (
                    <MoreActionsMenu
                      label="その他の操作"
                      roundOnPhone
                      actions={[
                        {
                          id: "discard",
                          label: "破棄",
                          icon: Trash2Icon,
                          destructive: true,
                          afterClose: true,
                          onSelect: onDiscard,
                        },
                      ]}
                    />
                  )}
                  <SaveButton
                    {...saveButton}
                    // 空の間は、押せない見た目にする。押すと、欄の下に理由が出る。
                    disabled={submit.disabled || form.blank}
                    showShortcut={false}
                    className="h-11 rounded-full px-5 text-base font-semibold"
                  />
                </>
              ),
            }
          : undefined
      }
      footer={
        onPhone ? (
          // 読み上げに伝える領域は、エラーの前から置く。文の出入りは、高さごと動かす。
          <m.div
            key={`message-${session}`}
            className="overflow-hidden text-sm"
            initial={false}
            animate={{ height: formError === undefined ? 0 : "auto" }}
            transition={HEIGHT_REVEAL}
          >
            <div className="border-t border-border px-5 py-3">{alert}</div>
          </m.div>
        ) : (
          <>
            {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
            {onDiscard !== undefined && (
              <DiscardButton
                key={`discard-${session}`}
                visible={!form.blank}
                disabled={form.saving}
                onClick={onDiscard}
                // 文字の左端を、上の欄と揃える。
                className="-ml-4"
              />
            )}
            <FooterMessageRow
              key={`message-${session}`}
              visible={formError !== undefined}
            >
              {alert}
            </FooterMessageRow>
            <div className="ml-auto flex shrink-0 items-center">
              <SaveButton {...saveButton} disabled={submit.disabled} />
            </div>
          </>
        )
      }
    >
      {onPhone ? (
        <div className="flex min-h-full flex-col">
          {notice !== undefined && <div className="mb-4">{notice}</div>}
          <label htmlFor={fieldId} className="sr-only">
            {field.label}
          </label>
          <PlainTextarea
            {...textarea}
            className={cn(
              "min-h-24 shrink-0 grow basis-auto text-[17px] leading-relaxed",
              spacing.field,
            )}
          />
          {error}
        </div>
      ) : (
        <>
          {notice}
          <div>
            <div className="grid gap-2">
              <Label htmlFor={fieldId}>{field.label}</Label>
              <Textarea
                {...textarea}
                className={cn(
                  "max-h-[min(24rem,45dvh)] min-h-36",
                  spacing.field,
                )}
              />
            </div>
            {error}
          </div>
        </>
      )}
    </FormDialog>
  );
}
