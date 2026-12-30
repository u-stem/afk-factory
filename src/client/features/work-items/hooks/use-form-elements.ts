import { useRef } from "react";

import type { ErrorField } from "@/client/features/work-items/lib/form-errors";

/** フォーカスを移す先の要素。ダイアログの部品が、描画のたびに ref で登録する。 */
export type FormElements = {
  title: HTMLTextAreaElement | null;
  kind: HTMLButtonElement | null;
  pattern: HTMLButtonElement | null;
  product: HTMLButtonElement | null;
  repository: HTMLButtonElement | null;
  causedBy: HTMLButtonElement | null;
  description: HTMLTextAreaElement | null;
  recording: HTMLButtonElement | null;
  docker: HTMLButtonElement | null;
  startAfter: HTMLButtonElement | null;
};

/**
 * 入力欄へフォーカスを移し、文字の末尾にカーソルを置く。
 *
 * @param input 移す先の入力欄。null なら何もしない。
 * @param options `focus` に渡す指定。
 */
export function focusInput(
  input: HTMLTextAreaElement | null,
  options?: FocusOptions,
) {
  if (input === null) return;
  input.focus(options);
  const end = input.value.length;
  input.setSelectionRange(end, end);
}

/** 札から選ぶ欄と、その札を登録する名前。 */
export const CHIP_ELEMENTS = {
  productId: "product",
  repository: "repository",
  kind: "kind",
  causedBy: "causedBy",
  pattern: "pattern",
  recording: "recording",
  docker: "docker",
  startAfter: "startAfter",
} as const satisfies Record<
  Exclude<ErrorField, "title" | "description">,
  keyof FormElements
>;

function focusField(field: ErrorField, elements: FormElements) {
  if (field === "title" || field === "description") {
    focusInput(elements[field]);
  } else {
    elements[CHIP_ELEMENTS[field]]?.focus();
  }
}

/**
 * タスクの入力の欄の要素を持ち、欄へフォーカスを移す。追加と編集のフォームが使う。
 *
 * @returns 欄の部品が要素を登録する `elements` と、欄へフォーカスを移す `focusField`、開いたときにタイトルへ移す `focusTitle`。
 *   `focusField` は、タイトルと説明では文字の末尾にカーソルを置き、ほかの欄では、その欄の札へ移す。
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
    docker: null,
    startAfter: null,
  });
  return {
    elements: elements.current,
    focusField: (field: ErrorField) => focusField(field, elements.current),
    focusTitle: (options?: FocusOptions) =>
      focusInput(elements.current.title, options),
  };
}
