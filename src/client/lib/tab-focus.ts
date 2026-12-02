// Tab の keydown からフォーカスの移動までは同じタスクの中で起きる。
// ここでは、ブラウザごとの差に備えて余裕を持たせた時間(ミリ秒)を使う。
const TAB_FOCUS_WINDOW_MS = 100;

/**
 * フォーカスの移動が Tab キーによるものかを判定する。
 *
 * ダイアログを閉じたときのように、スクリプトがフォーカスを戻しただけの移動と見分けるために使う。
 *
 * @param lastKey 直前に押されたキーの `KeyboardEvent.key`。まだ何も押されていなければ undefined。
 * @param elapsedMs そのキーを押してからの経過時間(ミリ秒)。
 */
export function isTabFocus(
  lastKey: string | undefined,
  elapsedMs: number,
): boolean {
  return lastKey === "Tab" && elapsedMs <= TAB_FOCUS_WINDOW_MS;
}
