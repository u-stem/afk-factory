import { isComposing, type KeyEvent } from "@/client/lib/keyboard";

function hasModifier(event: KeyEvent): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

/**
 * 修飾キーなしの、変換中でない Enter かを判定する。
 *
 * @param event キーイベント。
 */
export function isPlainEnter(event: KeyEvent): boolean {
  return event.key === "Enter" && !hasModifier(event) && !isComposing(event);
}

/**
 * 説明の「書く」と「プレビュー」を切り替えるショートカット(Apple の機器では ⌘ + Shift + P、それ以外では Ctrl + Shift + P)かを判定する。
 *
 * `matchesShortcut` は Shift との組み合わせを受けないので、ここで修飾キーを見る。
 * Shift を押すと `key` は大文字になるので、大文字小文字は区別しない。
 * 押しっぱなしによる繰り返しは、切り替えが往復して見えるので受けない。
 *
 * @param event キーイベント。
 * @param apple Apple の機器なら true。
 */
export function isPreviewShortcut(event: KeyEvent, apple: boolean): boolean {
  if (event.repeat || event.altKey || !event.shiftKey) return false;
  if (isComposing(event) || event.key.toLowerCase() !== "p") return false;
  return apple
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}
