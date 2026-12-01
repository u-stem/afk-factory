/**
 * Apple の機器かを判定する。ショートカットの修飾キーを ⌘ と Ctrl のどちらで出すかに使う。
 *
 * @param userAgent `navigator.userAgent` の値。
 */
export function isApplePlatform(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/.test(userAgent);
}

/**
 * ショートカットのキーを、画面に出す順に並べる。
 *
 * @param key 修飾キーと一緒に押す文字(例: "k")。
 * @param apple Apple の機器なら true。
 * @returns Apple なら `["⌘", "K"]`、それ以外なら `["Ctrl", "K"]` の形。
 */
export function shortcutKeys(key: string, apple: boolean): string[] {
  return [apple ? "⌘" : "Ctrl", key.toUpperCase()];
}

/** {@link matchesShortcut} が見るキーイベントの項目。`KeyboardEvent` の一部。 */
export type ShortcutEvent = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "repeat"
>;

/**
 * キーイベントが「修飾キー + 文字」のショートカットに当たるかを判定する。
 *
 * 修飾キーは Apple の機器では ⌘、それ以外では Ctrl だけを受ける。
 * macOS の入力欄で Ctrl+K(行末まで削除)を奪わないためである。
 * Shift や Alt との組み合わせ、押しっぱなしによる繰り返しは受けない。
 *
 * @param event キーイベント。
 * @param key 修飾キーと一緒に押す文字(例: "k")。大文字小文字は区別しない。
 * @param apple Apple の機器なら true。
 */
export function matchesShortcut(
  event: ShortcutEvent,
  key: string,
  apple: boolean,
): boolean {
  if (event.repeat || event.shiftKey || event.altKey) return false;
  if (event.key.toLowerCase() !== key.toLowerCase()) return false;
  return apple
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}
