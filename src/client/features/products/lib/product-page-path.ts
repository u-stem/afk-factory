import {
  productHistoryTitle,
  productSettingsTitle,
} from "@/client/features/products/lib/product-settings-title";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { isListViewPath, listPath } from "@/client/lib/list-paths";

/**
 * パスが、そのプロダクトのページ(一覧と履歴)か、その設定の画面かを決める。末尾の `/` は除いて比べる。
 *
 * @param pathname 比べるパス。
 * @param productId プロダクトの ID。
 */
export function isProductPagePath(
  pathname: string,
  productId: string,
): boolean {
  return (
    isListViewPath(pathname, `/products/${productId}`) ||
    isOnScreen(pathname, `/products/${productId}/settings`)
  );
}

/**
 * 「戻る」に覚えた画面が、どれかのプロダクトの画面なら、そのプロダクトの今の名前での見出しを返す。名前を変えた後に、覚えた名前を付け直すために使う。
 *
 * @param href 覚えた画面の行き先。パスに、クエリとハッシュが続いてよい。
 * @param products 生きているプロダクトの、ID と今の名前。
 * @returns 一覧なら名前、履歴なら「<名前>の履歴」、設定の画面なら「<名前>の設定」。
 *   ほかの画面と、一覧にないプロダクトの画面なら undefined。
 */
export function productScreenTitle(
  href: string,
  products: readonly { readonly id: string; readonly name: string }[],
): string | undefined {
  const pathname = href.replace(/[?#].*$/, "");
  for (const { id, name } of products) {
    const base = `/products/${id}`;
    if (isOnScreen(pathname, listPath("open", base))) return name;
    if (isOnScreen(pathname, listPath("history", base))) {
      return productHistoryTitle(name);
    }
    if (isOnScreen(pathname, `${base}/settings`)) {
      return productSettingsTitle(name);
    }
  }
  return undefined;
}
