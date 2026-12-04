/**
 * 読めなくても投げず、最後に読めた値を返す loader を作る。
 *
 * ルートの loader が投げると、アプリ全体がエラーの画面になる。
 * ルートの loader は、作業項目の保存などで読み直すたびに動くので、読めなかった値と関係ない操作を巻き込まないようにする。
 *
 * @param read 値を読む関数。読めなければ投げる。
 * @returns 値を読む関数。読めた値を覚え、次に読めなかったときに返す。一度も読めていなければ null を返す。
 */
export function createLastGoodLoader<T>(
  read: () => Promise<T>,
): () => Promise<T | null> {
  let last: T | null = null;
  return async () => {
    try {
      last = await read();
    } catch {
      // 読めなかったときは、最後に読めた値のまま返す。
    }
    return last;
  };
}
