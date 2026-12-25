/**
 * JSON の文字列を持つ列を読む。中身の形は、呼ぶ側が確かめる。
 *
 * @param text 列の値。
 * @returns 読んだ値。NULL と、JSON として読めない文字列は null。
 */
export function parseJsonColumn(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
