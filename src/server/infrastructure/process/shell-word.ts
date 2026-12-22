// 引用符なしでシェルに貼っても、そのまま1語として読まれる文字。
const SHELL_SAFE = /^[A-Za-z0-9_\-./:@%+=,]+$/;

/**
 * 文字列を、シェルの1語にする。
 *
 * @param text 1語にする文字列。
 * @returns 安全な文字だけなら、そのままの文字列。そうでなければ単一引用符で囲み、`'` は `'\''` にする。
 */
export function shellWord(text: string): string {
  return SHELL_SAFE.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}
