import { useRef } from "react";

import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { isFocusLost } from "@/client/lib/main-content";

/**
 * 欄が1つ以上ある設定の行で、保存か取り消しの後に、フォーカスを行の欄へ移す。
 *
 * 移すのは、次の描画の後である。待つ間に、フォーカスをフォームの外へ移していたら、引き戻さない。
 *
 * @returns 欄に渡す ref を返す `inputRef`、欄へ移す `focusField`、
 *   押したボタンが消えるときのために欄へ戻す `returnToField`(フォーカスが行の欄のどれかにあれば、そのままにする)。
 */
export function useRowFocus<Field extends string>() {
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});
  const focusField = useFocusAfterRender<Field>((field) => {
    const input = inputs.current[field];
    const active = document.activeElement;
    if (input?.form?.contains(active) === true || isFocusLost(active)) {
      input?.focus();
    }
  });
  return {
    inputRef: (field: Field) => (element: HTMLInputElement | null) => {
      inputs.current[field] = element;
    },
    focusField,
    returnToField: (field: Field) => {
      const elements: readonly unknown[] = Object.values(inputs.current);
      if (!elements.includes(document.activeElement)) focusField(field);
    },
  };
}
