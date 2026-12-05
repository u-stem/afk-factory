import { useEffect, useRef } from "react";

import { useCommandPalette } from "@/client/hooks/use-command-palette";

/**
 * コマンドパレットから求められたときに、欄へフォーカスを移す。
 *
 * 使う場面は2つある。
 * 開いたまま開くよう求められたダイアログが、最初の欄へ移すとき。
 * 画面の欄へ移すコマンド(プロダクトの設定の画面の「名前を変更」)を、その画面で選んだとき。
 * コマンドパレットが閉じるとフォーカスを失うので、パレットが閉じた後に移す。
 * 閉じる前に移しても、その移動は失われる。
 * 求められた回数は、このフックの中で処理した分を覚える。
 *
 * @param focusRequests 求められた回数。共有ダイアログのフックが返す回数か、画面が数える回数。
 * @param focusFirst 欄へフォーカスを移す関数。移すときは、その描画で渡されたものを使う。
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
