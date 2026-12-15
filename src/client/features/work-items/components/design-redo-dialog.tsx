import { useId, useLayoutEffect, useState } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  FieldError,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import { Label } from "@/client/components/ui/label";
import { Textarea } from "@/client/components/ui/textarea";
import {
  type RedoTarget,
  useDesignRedoForm,
} from "@/client/features/work-items/hooks/use-design-redo-form";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import type { DesignGate } from "@/client/features/work-items/lib/design-review";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import { focusMainHeading } from "@/client/lib/main-content";
import {
  DESIGN_REDO_DESCRIPTION,
  DESIGN_REDO_LABEL,
  DESIGN_REDO_NOTE_LABEL,
  DESIGN_REDO_PENDING_TEXT,
  DESIGN_REDO_SUBMIT_LABEL,
} from "@/shared/design-text";

/** 入力欄の見本。直してほしい点の例を挙げる。 */
const NOTE_PLACEHOLDER = "例: 既存の API の形は変えず、画面の側だけで直す";

/**
 * 設計のやり直しのダイアログ。「設計の確認」の節の「設計をやり直す」から開く。
 *
 * 形と動きは、修正依頼のダイアログと同じにする。注文は必須で、書くまで送る操作は押せない。
 * 注文は、人が設計を読んで書く、直してほしい点である。送るのは、開いたときに画面が見せていた設計の指紋である。
 * 設計が替わっていれば、サーバーが断る。画面を読み直して、確かめ直してもらう。
 * 頼むのに成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 閉じると、「設計の確認」の節が消え、回の一覧に、書き直す新しい回が出ているため。
 * 開いたボタンは節ごと消えるので、成功して閉じたときは、開く前の要素へは戻さず、本文の見出しへフォーカスを移す。
 *
 * @param itemId 作業項目の ID。
 * @param gate 設計の確認を待っている実行と、その設計(`designGateOf`)。待っていなければ undefined。
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 */
export function DesignRedoDialog({
  itemId,
  gate,
  dialog,
}: {
  itemId: string;
  gate: DesignGate<{ readonly id: string }> | undefined;
  dialog: ReturnType<typeof useScreenDialog>;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  // 開いたときに画面が見せていた設計。開いている間と、閉じる動きの間は、読み直しで設計が替わっても、動かさない。
  const [target, setTarget] = useState<RedoTarget | undefined>(undefined);
  useLayoutEffect(() => {
    if (open || gate === undefined) return;
    setTarget((current) =>
      current?.runId === gate.run.id && current.digest === gate.design.digest
        ? current
        : { runId: gate.run.id, digest: gate.design.digest },
    );
  }, [open, gate?.run.id, gate?.design.digest]);
  const form = useDesignRedoForm(itemId, target, open, () => setOpen(false));
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: form.focusField,
    resetAfterClose: form.resetAfterClose,
    // 開く前の要素が消えていく間か、もうなければ、本文の見出しへ移す。頼んだボタンは、節と一緒に消えるため。
    restoreFocus: () =>
      restoreFocusOr(form.takeRedone() ? focusMainHeading : undefined),
    discardFocusReturn,
  });
  const handleKeyDown = useFormShortcuts(undefined, () => {
    void form.submit();
  });
  const id = useId();
  const fieldId = `${id}-note`;
  const errorId = `${id}-note-error`;
  const { errors } = form;

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title={DESIGN_REDO_LABEL}
      // 説明は、文節の切れ目でだけ改行する。
      description={<Phrases text={DESIGN_REDO_DESCRIPTION} />}
      {...dialogProps}
      onSubmit={() => {
        void form.submit();
      }}
      onKeyDown={handleKeyDown}
      footer={
        <>
          {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
          <FooterMessageRow
            key={`message-${form.session}`}
            visible={errors.form !== undefined}
          >
            <FormAlert message={errors.form} failures={form.failures} />
          </FooterMessageRow>
          <div className="ml-auto flex shrink-0 items-center">
            <SaveButton
              label={DESIGN_REDO_SUBMIT_LABEL}
              pendingText={DESIGN_REDO_PENDING_TEXT}
              saving={form.saving}
              pending={form.pending}
              disabled={form.blank || target === undefined}
            />
          </div>
        </>
      }
    >
      <div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId}>{DESIGN_REDO_NOTE_LABEL}</Label>
          <Textarea
            id={fieldId}
            ref={form.textarea}
            value={form.note}
            onChange={(event) => form.setNote(event.target.value)}
            aria-invalid={errors.fields.note !== undefined || undefined}
            aria-describedby={
              errors.fields.note === undefined ? undefined : errorId
            }
            placeholder={NOTE_PLACEHOLDER}
            className="max-h-[min(24rem,45dvh)] min-h-36"
          />
        </div>
        <FieldError
          key={form.session}
          id={errorId}
          message={errors.fields.note}
        />
      </div>
    </FormDialog>
  );
}
