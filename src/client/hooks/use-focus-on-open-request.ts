import { useEffect, useLayoutEffect, useRef } from "react";

import { useCommandPalette } from "@/client/hooks/use-command-palette";
import { whenShownToScreenReaders } from "@/client/lib/screen-reader-wait";

/**
 * コマンドパレットから求められたときに、欄へフォーカスを移す。
 *
 * 使う場面は2つある。
 * 開いたまま開くよう求められたダイアログが、最初の欄へ移すとき。
 * 画面の欄へ移すコマンド(プロダクトの設定の画面の「名前を変更」)を、その画面で選んだとき。
 * パレットは閉じる動きの間、自分の外側を読み上げから外している(`aria-hidden`)。
 * 外れた欄へ移しても読み上げられないので、パレットが閉じ、欄が読み上げに戻ってから移す(`whenShownToScreenReaders`)。
 * 求められた回数は、このフックの中で処理した分を覚える。
 *
 * @param focusRequests 求められた回数。共有ダイアログのフックが返す回数か、画面が数える回数。
 * @param target フォーカスを移す先の欄を返す関数。まだ描かれていなければ null を返す。
 * @param focusFirst 欄へフォーカスを移す関数。移すときは、最後の描画で渡されたものを使う。
 */
export function useFocusOnOpenRequest(
  focusRequests: number,
  target: () => HTMLElement | null,
  focusFirst: () => void,
): void {
  const { open: paletteOpen } = useCommandPalette();
  const handledRequests = useRef(focusRequests);
  // 待つ間に描き直しても見張りを作り直さないよう、関数は ref で最新のものを読む。
  const latest = useRef({ target, focusFirst });
  useLayoutEffect(() => {
    latest.current = { target, focusFirst };
  });
  useEffect(() => {
    if (paletteOpen || focusRequests === handledRequests.current) return;
    handledRequests.current = focusRequests;
    const element = latest.current.target();
    if (element === null) return;
    return whenShownToScreenReaders(element, () => latest.current.focusFirst());
  }, [paletteOpen, focusRequests]);
}
