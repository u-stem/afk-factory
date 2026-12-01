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
