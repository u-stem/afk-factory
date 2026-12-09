import { InfoIcon } from "lucide-react";
import { useId } from "react";

import { DiscardButton } from "@/client/components/discard-button";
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
import type { Run } from "@/client/features/work-items/api/work-items-api";
import { useChangeRequestForm } from "@/client/features/work-items/hooks/use-change-request-form";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import {
  REQUEST_CONTENT_LABEL,
  revisionStreakNotice,
} from "@/client/features/work-items/lib/revision";
import { useFormDialogLifecycle } from "@/client/hooks/use-form-dialog-lifecycle";
import type { useScreenDialog } from "@/client/hooks/use-shared-dialog";

/**
 * 修正依頼のダイアログ。詳細の画面の「修正依頼」から開く。
 *
 * 形と動きは、編集のダイアログと同じにする。入力は下書きとして残り、「破棄」で捨てる。
 * 依頼に成功したら、画面の読み直しを待ってから閉じる。成功はトーストで知らせない。
 * 閉じると、上の帯が「依頼の取り消し」に替わり、実行のタブに並んだ依頼が出るため。
 * 依頼の数に上限は置かない。修正が続いているときは、入力欄の上に、やり直せることを静かに添える(`revisionStreakNotice`)。
 *
 * @param itemId 依頼を出す作業項目の ID。
 * @param runs 作業項目の実行。新しい順。修正が続いているかを決めるのに使う。
 * 依頼に成功して閉じるときは、押した「修正依頼」が「依頼の取り消し」と入れ替わっているので、開く前の要素へは戻さず、今ある操作へフォーカスを移す。
 *
 * @param dialog 画面が持つダイアログの開閉(`useScreenDialog`)。
 * @param focusActions 状態の操作の、今ある最初のボタンへフォーカスを移す関数。依頼に成功して閉じたときに使う。
 */
export function RequestChangesDialog({
  itemId,
  runs,
  dialog,
  focusActions,
}: {
  itemId: string;
  runs: readonly Run[];
  dialog: ReturnType<typeof useScreenDialog>;
  focusActions: () => void;
}) {
  const { open, setOpen, restoreFocusOr, discardFocusReturn } = dialog;
  const form = useChangeRequestForm(itemId, open, () => setOpen(false));
  const dialogProps = useFormDialogLifecycle({
    open,
    focusFirst: form.focusField,
    resetAfterClose: form.resetAfterClose,
    // 開く前の要素が消えていく間か、もうなければ、依頼に成功したときだけ、今ある操作へ移す。
    restoreFocus: () =>
      restoreFocusOr(form.takeRequested() ? focusActions : undefined),
    discardFocusReturn,
  });
  const handleKeyDown = useFormShortcuts(undefined, () => {
    void form.submit();
  });
  const id = useId();
  const fieldId = `${id}-content`;
  const errorId = `${id}-content-error`;
  const streak = revisionStreakNotice(runs);
  const { errors } = form;

  return (
    <FormDialog
      open={open}
      onOpenChange={setOpen}
      title="修正依頼"
      description="同じ PR にコミットを足して直します。"
      {...dialogProps}
      onSubmit={() => {
        void form.submit();
      }}
      onKeyDown={handleKeyDown}
      footer={
        <>
          {/* 開き方ごとに作り直す。兄弟どうしで key が重なると、React が古い部品を外せずに残すので、名前を分ける。 */}
          <DiscardButton
            key={`discard-${form.session}`}
            visible={!form.blank}
            disabled={form.saving}
            onClick={() => {
              // 入力は、閉じる動きが終わってから空に戻る(onCloseAutoFocus)。
              form.discard();
              setOpen(false);
            }}
          />
          <FooterMessageRow
            key={`message-${form.session}`}
            visible={errors.form !== undefined}
          >
            <FormAlert message={errors.form} failures={form.failures} />
          </FooterMessageRow>
          <div className="ml-auto flex shrink-0 items-center">
            <SaveButton
              label="依頼する"
              pendingText="依頼中"
              saving={form.saving}
              pending={form.pending}
            />
          </div>
        </>
      }
    >
      {streak !== undefined && (
        // 上限ではなく、静かな添え書き。知らせの帯と同じ控えめなトークンにする。
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-[13px]"
        >
          <InfoIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <p className="min-w-0 text-pretty">
            <Phrases text={streak} />
          </p>
        </div>
      )}
      <div>
        <div className="grid gap-2">
          <Label htmlFor={fieldId}>{REQUEST_CONTENT_LABEL}</Label>
          <Textarea
            id={fieldId}
            ref={form.textarea}
            value={form.content}
            onChange={(event) => form.setContent(event.target.value)}
            aria-invalid={errors.fields.content !== undefined || undefined}
            aria-describedby={
              errors.fields.content === undefined ? undefined : errorId
            }
            placeholder="例: 在庫が 0 個のときは、数の代わりに「在庫なし」と出す"
            className="max-h-[min(24rem,45dvh)] min-h-36"
          />
        </div>
        <FieldError
          key={form.session}
          id={errorId}
          message={errors.fields.content}
        />
      </div>
    </FormDialog>
  );
}
