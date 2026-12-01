/**
 * 開発サーバーの再起動を判断する、ファイルの集合の比較。
 */

/**
 * ファイルが増えたか減ったかを返す。
 *
 * 中身の変更は集合に現れないので、false になる。
 * 一時ファイルに書いてから名前を付け替える保存でも、最後の集合が同じなら false になる。
 *
 * @param previous 前回のファイルの相対パス。
 * @param next 今回のファイルの相対パス。
 */
export function haveFilesChanged(
  previous: ReadonlySet<string>,
  next: ReadonlySet<string>,
): boolean {
  if (previous.size !== next.size) return true;
  for (const path of next) {
    if (!previous.has(path)) return true;
  }
  return false;
}
