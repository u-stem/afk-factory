/**
 * プロダクトの設定の画面の見出しを作る。
 *
 * 名前の末尾が半角の英数字のときだけ、「の設定」との間に半角の空白を1つ入れる。日本語、記号、全角の文字には入れない。
 *
 * @param name プロダクトの名前。
 * @returns 見出し。タブの題と「戻る」に覚える名前も、これを使う。
 */
export function productSettingsTitle(name: string): string {
  return titleOf(name, "の設定");
}

/**
 * プロダクトの履歴の画面の見出しを作る。空白の入れ方は `productSettingsTitle` と同じである。
 *
 * @param name プロダクトの名前。
 */
export function productHistoryTitle(name: string): string {
  return titleOf(name, "の履歴");
}

function titleOf(name: string, suffix: string): string {
  return /[A-Za-z0-9]$/.test(name) ? `${name} ${suffix}` : `${name}${suffix}`;
}
