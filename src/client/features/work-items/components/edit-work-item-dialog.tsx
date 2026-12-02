import { m } from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import {
  DiscardButton,
  FormAlert,
  SaveButton,
} from "@/client/features/work-items/components/form-feedback";
import { WorkItemFields } from "@/client/features/work-items/components/work-item-fields";
import { WorkItemFormDialog } from "@/client/features/work-items/components/work-item-form-dialog";
import { firstErrorField } from "@/client/features/work-items/lib/form-errors";
import { useDescriptionTabs } from "@/client/features/work-items/hooks/use-description-tabs";
import { useEditWorkItemForm } from "@/client/features/work-items/hooks/use-edit-work-item-form";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import { EASE_OUT, SELECTION_SLIDE } from "@/client/lib/motion";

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
  // エラーが出ているか。狭い幅では、1行目の高さがこれで決まる。
  const hasMessage = errors.form !== undefined;
  const { focusTitle } = form;
  const tabs = useDescriptionTabs(() => elements.description);
  // 中身が描かれているか。閉じる動きの途中も true のままで、外し終えたら false に戻す。
  const mounted = useRef(false);
  useEffect(() => {
    if (!open) return;
    // 閉じる動きの途中に開き直すと、Radix は中身を作り直さず、onOpenAutoFocus を呼ばない。代わりにタイトルへ移す。
    if (mounted.current) {
      focusTitle();
      tabs.setTab("write");
    }
    mounted.current = true;
    // 開閉が変わったときだけ動かす。focusTitle は描画のたびに作り直されるので、依存に入れない。
  }, [open]);
  const handleKeyDown = useFormShortcuts(tabs, () => {
    void form.save();
  });

  // 保存に失敗して説明にエラーがあるときは、「書く」へ戻す。プレビュー中は入力欄が隠れていて、エラーの赤い枠も見えない。
  // フォーカスの移動は form 側が先に試すが、隠れた入力欄は受けない(inert)。戻して inert が外れた描画の後に、ここで移す。
  useLayoutEffect(() => {
    if (errors.fields.description === undefined) return;
    tabs.returnToWrite(firstErrorField(errors) === "description");
    // 保存の失敗ごとに一度だけ動かす。
  }, [form.failures]);

  return (
    <WorkItemFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="作業項目を編集"
      description="質問されなくても進められるように書きます。"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        form.focusTitle();
      }}
      onCloseAutoFocus={(event) => {
        // Radix は DialogTrigger へ戻そうとするが、このダイアログには無い。「編集」ボタンへ自分で戻す。
        event.preventDefault();
        // 閉じる動きが終わってから消す。動きの途中で消すと、文が消えるちらつきになる。
        // 破棄した入力と保存した入力も、ここで保存した値に戻る。
        form.resetAfterClose();
        // 開き直したときは、「書く」から始める。閉じる動きの途中で替えると、中身が入れ替わって見える。
        tabs.setTab("write");
        returnFocus();
      }}
      onExitComplete={() => {
        mounted.current = false;
      }}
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
          {/* 狭い幅では、エラーを1行目に、操作を2行目に置く。追加のダイアログと同じ組み方にする。 */}
          {/* 左の「破棄」が出入りして幅が変わるとき、文が飛ばずに滑って移るよう、位置だけを動かす。 */}
          <m.div
            layout="position"
            transition={SELECTION_SLIDE}
            className="min-w-0 flex-1 text-sm max-sm:order-first max-sm:basis-full"
          >
            {/* 狭い幅の1行目は、エラーがないあいだ、高さ 0 に畳む。出入りは、高さごと動かす。 */}
            {/* 広い幅では、操作と同じ行に置くので、高さを動かさない(CSS で auto に固定する)。 */}
            <m.div
              className="max-sm:overflow-hidden sm:h-auto!"
              initial={false}
              animate={{ height: hasMessage ? "auto" : 0 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
            >
              {/* 下の操作との隙間は、動く箱の中に持たせる。外に持たせると、高さ 0 でも隙間が残る。 */}
              <div className="max-sm:pb-2">
                <FormAlert message={errors.form} failures={form.failures} />
              </div>
            </m.div>
          </m.div>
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
