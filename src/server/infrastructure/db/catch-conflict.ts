/** 書き込みが一意の制約に当たったことを表す値。 */
export const CONFLICT = Symbol("conflict");

/**
 * 書き込みが、`messages` のどれかの一意の制約に当たったら `CONFLICT` を返す。ほかの例外は、そのまま投げる。
 *
 * 先に読んで確かめず、制約に任せる。確かめてから書くまでの間に、ほかの書き込みが入っても防げるため。
 * SQLite のエラーの文で見分けられるのは、クエリビルダーの呼び出しだけである。
 * `db.run(sql…)` は、エラーを DrizzleError に包んで文を変えるので、書き込みをそちらへ移さない。
 *
 * @param write 書き込む関数。
 * @param messages 当たったとみなす、SQLite のエラーの文。1つか、その並び。
 * @returns 書き込みの戻り値か、`CONFLICT`。
 */
export function catchConflict<T>(
  write: () => T,
  messages: string | readonly string[],
): T | typeof CONFLICT {
  try {
    return write();
  } catch (error) {
    const known = typeof messages === "string" ? [messages] : messages;
    if (error instanceof Error && known.includes(error.message)) {
      return CONFLICT;
    }
    throw error;
  }
}
