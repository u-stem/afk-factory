import { isOnScreen } from "@/client/lib/arrival-focus";

/**
 * パスが、そのプロダクトのページ(作業項目と設定の、どちらかのタブ)かを決める。末尾の `/` は除いて比べる。
 *
 * @param pathname 比べるパス。
 * @param productId プロダクトの ID。
 */
export function isProductPagePath(
  pathname: string,
  productId: string,
): boolean {
  return (
    isOnScreen(pathname, `/products/${productId}`) ||
    isOnScreen(pathname, `/products/${productId}/settings`)
  );
}
