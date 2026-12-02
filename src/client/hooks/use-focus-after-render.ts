import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * 次の描画を終えてから、フォームの欄へフォーカスを移す。
 *
 * 保存の結果は、状態を更新して再描画されるまで画面に反映されない。
 * 成功では入力が空になる前、失敗ではエラーの属性(aria-invalid など)が付く前に移すと、
 * カーソルの位置と読み上げが古い状態のままになる。そこで、移す先だけを覚え、描画の後(レイアウトの段階)で移す。
 *
 * @param focusField 欄へフォーカスを移す関数。移すときは、その描画で渡されたものを使う。
 * @returns 移す先の欄を覚える関数。次の描画の後に、最後に覚えた欄へ1度だけ移す。
 *   この関数は、描画をまたいでも同じものを返す。
 */
export function useFocusAfterRender<F extends string>(
  focusField: (field: F) => void,
): (field: F) => void {
  const pending = useRef<F | undefined>(undefined);
  useLayoutEffect(() => {
    const field = pending.current;
    if (field === undefined) return;
    pending.current = undefined;
    focusField(field);
  });
  return useCallback((field: F) => {
    pending.current = field;
  }, []);
}
