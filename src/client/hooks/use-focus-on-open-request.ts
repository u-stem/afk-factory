import { useEffect, useRef } from "react";

import { useCommandPalette } from "@/client/hooks/use-command-palette";

/**
 * 開いたまま開くよう求められたときに、ダイアログの最初の欄へフォーカスを移す。
 *
 * コマンドパレットが閉じるとフォーカスを失うので、パレットが閉じた後に移す。
 * 閉じる前に移しても、その移動は失われる。
 * 求められた回数は、このフックの中で処理した分を覚える。
 *
 * @param focusRequests 開いたまま開くよう求められた回数。共有ダイアログのフックが返す。
 * @param focusFirst 最初の欄へフォーカスを移す関数。移すときは、その描画で渡されたものを使う。
 */
export function useFocusOnOpenRequest(
  focusRequests: number,
  focusFirst: () => void,
): void {
  const { open: paletteOpen } = useCommandPalette();
  const handledRequests = useRef(focusRequests);
  useEffect(() => {
    if (paletteOpen || focusRequests === handledRequests.current) return;
    handledRequests.current = focusRequests;
    focusFirst();
  });
}
