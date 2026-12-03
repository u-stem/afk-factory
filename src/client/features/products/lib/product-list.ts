/**
 * ルートの loader が読む、生きているプロダクトの一覧。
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

// 一度も読めていないときに返す空の一覧。いつも同じ配列を返し、受け取る側の依存を変えないため。
const NO_ITEMS: readonly never[] = [];

/**
 * ルートの loader の一覧から、読めた項目を取り出す。
 *
 * @param list `createProductListLoader` の関数が返した一覧。
 * @returns 読めていれば、その項目の配列そのもの。一度も読めていなければ、いつも同じ空の配列。
 */
export function loadedItems<T>(list: ProductList<T>): readonly T[] {
  return list.status === "loaded" ? list.items : NO_ITEMS;
}
