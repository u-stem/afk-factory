import { useState } from "react";

import type { ComposerField } from "@/client/features/work-items/lib/composer-chips";

/** スマホの入力の画面の、開いている面。 */
export type Composer = ReturnType<typeof useComposer>;

/**
 * スマホの入力の画面から開く面の状態を持つ。入力の値は、追加と編集のフォームが持つ。
 *
 * @param round 開き直したか、入力を空に戻すたびに変わる値。
 * @returns `sheet` は、札から開いた面。閉じる動きの間も、欄は残す。`preview` は、プレビューの面。
 */
export function useComposer(round: string) {
  // どちらも、その状態にしたときの `round` を持つ。閉じて開き直したら、前の開き方の面は出さない。
  const [sheet, setSheet] = useState<{
    readonly field: ComposerField;
    readonly round: string | undefined;
  }>({ field: "kind", round: undefined });
  const [previewRound, setPreviewRound] = useState<string>();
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
  };
}
