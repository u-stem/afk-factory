/**
 * ルートの loader が読む、生きているプロダクトの一覧。
 *
 * `failed` は、一度も読めていないこと。読めた後に失敗したときは、最後に読めた一覧を `loaded` で返す。
 */
type ProductList<T> =
  | { readonly status: "loaded"; readonly items: readonly T[] }
  | { readonly status: "failed" };

/**
 * ルートの loader が読んだ一覧を、プロダクトの一覧に直す。
 *
 * @param items 最後に読めた一覧。一度も読めていなければ null。
 * @returns 読めていれば `loaded`、一度も読めていなければ `failed`。
 */
export function toProductList<T>(items: readonly T[] | null): ProductList<T> {
  return items === null ? { status: "failed" } : { status: "loaded", items };
}

// 一度も読めていないときに返す空の一覧。いつも同じ配列を返し、受け取る側の依存を変えないため。
const NO_ITEMS: readonly never[] = [];

/**
 * ルートの loader の一覧から、読めたタスクを取り出す。
 *
 * @param list `toProductList` が返した一覧。
 * @returns 読めていれば、そのタスクの配列そのもの。一度も読めていなければ、いつも同じ空の配列。
 */
export function loadedItems<T>(list: ProductList<T>): readonly T[] {
  return list.status === "loaded" ? list.items : NO_ITEMS;
}
