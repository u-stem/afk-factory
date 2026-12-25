/**
 * プロダクトの設定の画面の URL の問い合わせ(`repository`)を読む。
 *
 * ルーターは、問い合わせの値を JSON として読めるときは、文字列以外にする。`owner/name` はいつも文字列のまま残る。
 *
 * @param value URL の問い合わせから読んだ値。
 * @returns 空でない文字列ならそのリポジトリ。ほかは undefined(行を指さない)。
 */
export function parseSettingsRepository(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
