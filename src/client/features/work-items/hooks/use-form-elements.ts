import { useRef } from "react";

import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import { focusPatternField } from "@/client/features/work-items/lib/pattern-focus";

/** 開始日時の欄の、いま出ている要素。日時の入力か、付けるボタンである。 */
export type StartAfterElement = HTMLInputElement | HTMLButtonElement;

/** フォーカスを移す先の要素。ダイアログの部品が、描画のたびに ref で登録する。 */
export type FormElements = {
  title: HTMLInputElement | null;
  kind: HTMLDivElement | null;
  pattern: HTMLDivElement | null;
  product: HTMLButtonElement | null;
  repository: HTMLButtonElement | null;
  causedBy: HTMLButtonElement | null;
  description: HTMLTextAreaElement | null;
  startAfter: StartAfterElement | null;
};

/**
 * 入力欄へフォーカスを移し、文字の末尾にカーソルを置く。
 *
 * @param input 移す先の入力欄。null なら何もしない。
 */
export function focusInput(
  input: HTMLInputElement | HTMLTextAreaElement | null,
) {
  if (input === null) return;
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

function focusField(field: ErrorField, elements: FormElements) {
  switch (field) {
    case "title":
      focusInput(elements.title);
      return;
    case "kind":
      elements.kind
        ?.querySelector<HTMLElement>('[role="radio"][data-state="checked"]')
        ?.focus();
      return;
    case "pattern":
      focusPatternField(elements.pattern);
      return;
    case "productId":
      elements.product?.focus();
      return;
    case "repository":
      elements.repository?.focus();
      return;
    case "causedBy":
      elements.causedBy?.focus();
      return;
    case "description":
      focusInput(elements.description);
      return;
    case "startAfter":
      elements.startAfter?.focus();
      return;
  }
}

/**
 * 作業項目の入力の欄の要素を持ち、欄へフォーカスを移す。追加と編集のフォームが使う。
 *
 * @returns 欄の部品が要素を登録する `elements` と、欄へフォーカスを移す `focusField`。
 *   `focusField` は、タイトルと説明では文字の末尾にカーソルを置き、種別では選ばれた項目へ、パターンでは最初のチェックボックスへ(なければ欄の箱へ)移す。
 *   プロダクトとリポジトリと原因の項目では選択欄の引き金へ、開始日時では日時の入力(出ていなければ付けるボタン)へ移す。
 *   `isStartAfterIncomplete` は、開始日時が途中までしか打たれていないかを答える。そのときブラウザは、値を空にして返すので、値だけでは、付けていないことと見分けられない。
 */
export function useFormElements() {
  const elements = useRef<FormElements>({
    title: null,
    kind: null,
    pattern: null,
    product: null,
    repository: null,
    causedBy: null,
    description: null,
    startAfter: null,
  });
  return {
    elements: elements.current,
    focusField: (field: ErrorField) => focusField(field, elements.current),
    isStartAfterIncomplete: () => {
      const element = elements.current.startAfter;
      return element instanceof HTMLInputElement && element.validity.badInput;
    },
  };
}
