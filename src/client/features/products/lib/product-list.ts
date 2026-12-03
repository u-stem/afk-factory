/**
 * サイドバーと ⌘K に並べる、プロダクトの一覧。
 *
 * `failed` は、一度も読めていないこと。読めた後に失敗したときは、最後に読めた一覧を `loaded` で返す。
 */
type ProductList<T> =
  | { readonly status: "loaded"; readonly items: readonly T[] }
  | { readonly status: "failed" };

/**
 * プロダクトの一覧を読む loader を作る。読めなくても投げず、最後に読めた一覧を返す。
 *
 * ルートの loader が投げると、アプリ全体がエラーの画面になる。
 * ルートの loader は、作業項目の保存などで読み直すたびに動くので、プロダクトと関係ない操作を巻き込まないようにする。
 *
 * @param read 一覧を読む関数。読めなければ投げる。
 * @returns 一覧を読む関数。読めた一覧を覚え、次に読めなかったときに返す。
 */
export function createProductListLoader<T>(
  read: () => Promise<readonly T[]>,
): () => Promise<ProductList<T>> {
  let last: readonly T[] | undefined;
  return async () => {
    try {
      const items = await read();
      last = items;
      return { status: "loaded", items };
    } catch {
      return last === undefined
        ? { status: "failed" }
        : { status: "loaded", items: last };
    }
  };
}
