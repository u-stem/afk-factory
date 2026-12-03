import { useCallback, useRef } from "react";

import { useFocusAfterRender } from "@/client/hooks/use-focus-after-render";
import { isFocusLost } from "@/client/lib/main-content";

/**
 * ダイアログの外の入力欄(一覧の上に固定した、足すための欄)の、フォーカスの扱いをまとめる。
 *
 * 保存の結果を描いてから入力欄へ戻す。成功では入力が空になる前、失敗ではエラーの属性が付く前に移さないため。
 * 保存を待つ間に、フォーカスをフォームの外(行のリンクなど)へ移していたら、そこから引き戻さない。
 *
 * @returns 入力欄に渡す `inputRef`、すぐ入力欄へ移す `focusInput`、次の描画の後に入力欄へ戻す `focusInputAfterRender`。
 *   関数は、描画をまたいでも同じものを返す。
 */
export function useInlineInputFocus() {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const focusInput = useCallback(() => {
    inputRef.current?.focus();
  }, []);
  const requestFocus = useFocusAfterRender<"input">(() => {
    const input = inputRef.current;
    const active = document.activeElement;
    if (input?.form?.contains(active) === true || isFocusLost(active)) {
      focusInput();
    }
  });
  const focusInputAfterRender = useCallback(() => {
    requestFocus("input");
  }, [requestFocus]);
  return { inputRef, focusInput, focusInputAfterRender };
}
