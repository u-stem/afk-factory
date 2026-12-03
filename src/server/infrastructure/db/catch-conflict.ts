/** 書き込みが一意の制約に当たったことを表す値。 */
export const CONFLICT = Symbol("conflict");

/**
 * 書き込みが、`message` の一意の制約に当たったら `CONFLICT` を返す。ほかの例外は、そのまま投げる。
 *
 * 先に読んで確かめず、制約に任せる。確かめてから書くまでの間に、ほかの書き込みが入っても防げるため。
 * SQLite のエラーの文で見分けられるのは、クエリビルダーの呼び出しだけである。
 * `db.run(sql…)` は、エラーを DrizzleError に包んで文を変えるので、書き込みをそちらへ移さない。
 *
 * @param write 書き込む関数。
 * @param message 当たったとみなす、SQLite のエラーの文。
 * @returns 書き込みの戻り値か、`CONFLICT`。
 */
export function catchConflict<T>(
  write: () => T,
  message: string,
): T | typeof CONFLICT {
  try {
    return write();
  } catch (error) {
    if (error instanceof Error && error.message === message) return CONFLICT;
    throw error;
  }
}
