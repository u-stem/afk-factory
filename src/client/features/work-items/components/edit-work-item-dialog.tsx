import { useId } from "react";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  DiscardButton,
  FooterMessageRow,
  FormAlert,
  SaveButton,
} from "@/client/features/work-items/components/form-feedback";
import { WorkItemFields } from "@/client/features/work-items/components/work-item-fields";
import { WorkItemFormDialog } from "@/client/features/work-items/components/work-item-form-dialog";
import { useEditWorkItemForm } from "@/client/features/work-items/hooks/use-edit-work-item-form";
import { useFormDialogLifecycle } from "@/client/features/work-items/hooks/use-form-dialog-lifecycle";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";

/**
 * 作業項目を編集するダイアログ。詳細の画面の「編集」から開く。
 *
 * 形と動きは、追加のダイアログと同じにする。保存に成功したら、画面の読み直しを待ってから閉じる。
 * 成功はトーストで知らせない。閉じると、新しい値が後ろの画面に見えるため。
 */
export function EditWorkItemDialog({
  item,
  open,
  onOpenChange,
  returnFocus,
}: {
  item: WorkItemDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => void;
}) {
  const form = useEditWorkItemForm(item, open, () => onOpenChange(false));
  const id = useId();
  const titleId = `${id}-title`;
  const kindLabelId = `${id}-kind`;
  const descriptionId = `${id}-description`;
  const errorId = (field: string) => `${id}-${field}-error`;
  const { values, errors, elements } = form;
  const { tabs, dialogProps } = useFormDialogLifecycle({
    open,
    form,
    restoreFocus: returnFocus,
  });
  const handleKeyDown = useFormShortcuts(tabs, () => {
    void form.save();
  });

  return (
    <WorkItemFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="作業項目を編集"
      description="質問されなくても進められるように書きます。"
      {...dialogProps}
      onSubmit={() => {
        void form.save();
      }}
      onKeyDown={handleKeyDown}
      footer={
        <>
          <DiscardButton
            visible={form.changed}
            disabled={form.saving}
            onClick={() => {
              // 入力は、閉じる動きが終わってから保存した値に戻る(onCloseAutoFocus)。
              form.discard();
              onOpenChange(false);
            }}
          />
          <FooterMessageRow visible={errors.form !== undefined}>
            <FormAlert message={errors.form} failures={form.failures} />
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
      <WorkItemFields
        ids={{
          title: titleId,
          kindLabel: kindLabelId,
          description: descriptionId,
          error: errorId,
        }}
        values={values}
        errors={errors}
        elements={elements}
        tabs={tabs}
        onTitleChange={form.setTitle}
        onKindChange={form.setKind}
        onDescriptionChange={form.setDescription}
      />
    </WorkItemFormDialog>
  );
}
