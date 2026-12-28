import { useRef } from "react";

import type { ErrorField } from "@/client/features/work-items/lib/form-errors";
import { focusPatternField } from "@/client/features/work-items/lib/pattern-focus";

/** フォーカスを移す先の要素。ダイアログの部品が、描画のたびに ref で登録する。 */
export type FormElements = {
  title: HTMLInputElement | HTMLTextAreaElement | null;
  kind: HTMLElement | null;
  pattern: HTMLElement | null;
  product: HTMLButtonElement | null;
  repository: HTMLButtonElement | null;
  causedBy: HTMLButtonElement | null;
  description: HTMLTextAreaElement | null;
  recording: HTMLButtonElement | null;
  startAfter: HTMLButtonElement | null;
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

// 要素へそのままフォーカスを移す欄と、その要素。ほかの欄は、`focusField` が移す所を決める。
const PLAIN_FOCUS = {
  productId: "product",
  repository: "repository",
  causedBy: "causedBy",
  recording: "recording",
  startAfter: "startAfter",
} as const satisfies Record<
  Exclude<ErrorField, "title" | "kind" | "pattern" | "description">,
  keyof FormElements
>;

function focusField(field: ErrorField, elements: FormElements) {
  switch (field) {
    case "title":
      focusInput(elements.title);
      return;
    case "kind": {
      const chosen = elements.kind?.querySelector<HTMLElement>(
        '[role="radio"][data-state="checked"]',
      );
      // スマホの札は、中に選択肢を持たない。札そのものへ移す。
      (chosen ?? elements.kind)?.focus();
      return;
    }
    case "pattern":
      focusPatternField(elements.pattern);
      return;
    case "description":
      focusInput(elements.description);
      return;
    default:
      elements[PLAIN_FOCUS[field]]?.focus();
  }
}

/**
 * タスクの入力の欄の要素を持ち、欄へフォーカスを移す。追加と編集のフォームが使う。
 *
 * @returns 欄の部品が要素を登録する `elements` と、欄へフォーカスを移す `focusField`。
 *   `focusField` は、タイトルと説明では文字の末尾にカーソルを置き、種別では選ばれた項目へ(なければ欄そのものへ)、パターンでは最初のチェックボックスへ(なければ欄の箱へ)移す。
 *   プロダクトとリポジトリと原因のタスクでは選択欄の引き金へ、録画ではチェックボックスへ、開始日時では日時を選ぶボタンへ移す。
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
    recording: null,
    startAfter: null,
  });
  return {
    elements: elements.current,
    focusField: (field: ErrorField) => focusField(field, elements.current),
  };
}
