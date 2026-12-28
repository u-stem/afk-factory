import { type ReactNode, useId } from "react";

import { FormDialog } from "@/client/components/form-dialog";
import {
  AttachedImagesField,
  AttachedImagesList,
} from "@/client/features/work-items/components/attached-images-field";
import { ComposerActions } from "@/client/features/work-items/components/composer-actions";
import { ComposerChips } from "@/client/features/work-items/components/composer-chips";
import { ComposerSheets } from "@/client/features/work-items/components/composer-sheet";
import { ReadinessResult } from "@/client/features/work-items/components/readiness-result";
import { WorkItemComposer } from "@/client/features/work-items/components/work-item-composer";
import { WorkItemDialogFooter } from "@/client/features/work-items/components/work-item-dialog-footer";
import { WorkItemDialogMessages } from "@/client/features/work-items/components/work-item-dialog-messages";
import { WorkItemFields } from "@/client/features/work-items/components/work-item-fields";
import type { AttachedImages } from "@/client/features/work-items/hooks/use-attached-images";
import { useComposer } from "@/client/features/work-items/hooks/use-composer";
import { focusInput } from "@/client/features/work-items/hooks/use-form-elements";
import { useFormShortcuts } from "@/client/features/work-items/hooks/use-form-shortcuts";
import type { useWorkItemDialogLifecycle } from "@/client/features/work-items/hooks/use-work-item-dialog-lifecycle";
import { descriptionHint } from "@/client/features/work-items/lib/description-hint";
import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import type { WorkItemDialogControls } from "@/client/features/work-items/lib/work-item-dialog-controls";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";

/**
 * タスクの追加と編集のダイアログの、共有する枠と中身。入力の値と、保存の決まりは、使う側が持つ。
 *
 * スマホの幅では、書くことだけに使う画面にする。題と説明を枠なしで書き、ほかの欄は、キーボードのすぐ上の札から選ぶ。
 * ほかの幅では、すべての欄を並べたダイアログにする。
 * どちらも同じ入力を受けるので、開いたまま幅が変わっても、書いた内容は残る。
 *
 * @param description 見出しの下の文。
 * @param showsDescriptionOnPhone スマホの幅でも、その文を見せるか。書く人が知らないこと(元にした改善案など)を言うときに見せる。
 * @param emptied 開いたまま、入力を空に戻した回数。
 * @param wide 広い幅で、2つの欄に分けるか。
 * @param images 付けている画像と、ファイルを運んでいる途中か。画像を付けられないダイアログでは省く。
 * @param onSave 保存する関数。
 */
export function WorkItemDialog({
  open,
  onOpenChange,
  title,
  description,
  showsDescriptionOnPhone = false,
  lifecycle: { tabs, dialogProps },
  inputs,
  controls,
  emptied = 0,
  wide,
  images,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  showsDescriptionOnPhone?: boolean;
  lifecycle: ReturnType<typeof useWorkItemDialogLifecycle>;
  inputs: WorkItemInputs;
  controls: WorkItemDialogControls;
  emptied?: number;
  wide: boolean;
  images?: { readonly attached: AttachedImages; readonly dragging: boolean };
  onSave: () => void;
}) {
  const onPhone = usePhoneWidth();
  const { session, elements, values } = inputs;
  const composer = useComposer(inputs, `${session}-${emptied}`);
  const onKeyDown = useFormShortcuts(onPhone ? undefined : tabs, onSave);
  const id = useId();
  const errorId = (field: ErrorField) => `${id}-${field}-error`;
  const { readiness } = controls;
  const result = readiness !== undefined && (
    <ReadinessResult
      regionRef={readiness.regionRef}
      view={readiness.view}
      stale={readiness.stale}
    />
  );
  // 幅が変わっても枠を作り直さないよう、枠は1つだけ置き、渡すものを替える。
  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={title}
        description={description}
        {...dialogProps}
        onSubmit={onSave}
        onKeyDown={onKeyDown}
        wide={wide}
        composer={
          onPhone
            ? {
                showsDescription: showsDescriptionOnPhone,
                actions: (
                  <ComposerActions
                    controls={controls}
                    composer={composer}
                    written={inputs.questionLockedNote === undefined}
                    empty={values.title.trim() === ""}
                    focusDescription={() => focusInput(elements.description)}
                  />
                ),
              }
            : undefined
        }
        footer={
          onPhone ? (
            <ComposerChips
              inputs={inputs}
              attached={images?.attached}
              onPress={composer.sheet.show}
              errorId={errorId}
            >
              <WorkItemDialogMessages
                key={`message-${session}`}
                controls={controls}
                className="pt-2.5"
              />
            </ComposerChips>
          ) : (
            <WorkItemDialogFooter controls={controls} session={session} />
          )
        }
      >
        {onPhone ? (
          <WorkItemComposer
            inputs={inputs}
            description={composer.description}
            hint={descriptionHint(values.kind)}
            errorId={errorId}
          >
            {images !== undefined && (
              <AttachedImagesList
                key={`images-${session}`}
                attached={images.attached}
              />
            )}
            {result}
          </WorkItemComposer>
        ) : (
          <WorkItemFields
            {...inputs}
            tabs={tabs}
            emptied={emptied}
            twoPane={wide}
            afterDescription={
              <>
                {images !== undefined && (
                  <AttachedImagesField key={`images-${session}`} {...images} />
                )}
                {result}
              </>
            }
          />
        )}
      </FormDialog>
      {onPhone && (
        <ComposerSheets open={open} composer={composer} inputs={inputs} />
      )}
    </>
  );
}
