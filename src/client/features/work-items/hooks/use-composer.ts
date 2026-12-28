import { useState } from "react";

import type { ComposerField } from "@/client/features/work-items/lib/composer-chips";
import type { WorkItemInputs } from "@/client/features/work-items/lib/work-item-inputs";
import {
  descriptionTemplate,
  usesTemplate,
  withTemplate,
} from "@/shared/description-template";

/** スマホの入力の画面の、開いている面と、説明の見せ方。 */
export type Composer = ReturnType<typeof useComposer>;

/**
 * スマホの入力の画面の状態を持つ。入力の値は、追加と編集のフォームが持つ。
 *
 * 説明は、種別のテンプレートのままなら、空に見せる。小さい画面が、見出しで埋まるのを避けるため。
 * 保存される説明は、どちらでも同じである(`finishDescription`)。
 * 「見出しを入れる」を選んだら、テンプレートも、そのまま見せる。
 *
 * @param inputs 入力の値と、それを変える関数。
 * @param round 開き直したか、入力を空に戻すたびに変わる値。
 * @returns `sheet` は、札から開いた面。閉じる動きの間も、欄は残す。`preview` は、プレビューの面。
 *   `description` は、欄に見せる説明。`insertTemplate` は、見出しを入れる関数で、もう入っていれば undefined。
 */
export function useComposer(inputs: WorkItemInputs, round: string) {
  // どれも、その状態にしたときの `round` を持つ。閉じて開き直したら、前の開き方の面と見出しは、出さない。
  const [sheet, setSheet] = useState<{
    readonly field: ComposerField;
    readonly round: string | undefined;
  }>({ field: "kind", round: undefined });
  const [previewRound, setPreviewRound] = useState<string>();
  const [templateRound, setTemplateRound] = useState<string>();
  const { kind, description } = inputs.values;
  const shown =
    templateRound !== round && description === descriptionTemplate(kind)
      ? ""
      : description;
  return {
    sheet: {
      field: sheet.field,
      open: sheet.round === round,
      show: (field: ComposerField) => setSheet({ field, round }),
      close: () => setSheet(({ field }) => ({ field, round: undefined })),
    },
    preview: {
      open: previewRound === round,
      onOpenChange: (open: boolean) =>
        setPreviewRound(open ? round : undefined),
    },
    description: shown,
    insertTemplate: usesTemplate(shown)
      ? undefined
      : () => {
          setTemplateRound(round);
          inputs.onDescriptionChange(withTemplate(kind, shown));
        },
  };
}
