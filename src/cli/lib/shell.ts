// 引用符なしでシェルに貼っても、そのまま1語として読まれる文字。
const SHELL_SAFE = /^[A-Za-z0-9_\-./:@%+=,]+$/;

/**
 * シェルに貼れる1語にする。
 *
 * 安全な文字だけなら、そのまま返す。
 * そうでなければ単一引用符で囲み、`'` は `'\''` に直す。
 *
 * @param text 1語にしたい文字列。
 */
export function shellWord(text: string): string {
  return SHELL_SAFE.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}
