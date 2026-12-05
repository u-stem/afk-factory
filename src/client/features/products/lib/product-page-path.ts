import { isOnScreen } from "@/client/lib/arrival-focus";

/**
 * パスが、そのプロダクトのページ(未完了と完了の表示)か、その設定の画面かを決める。末尾の `/` は除いて比べる。
 *
 * @param pathname 比べるパス。
 * @param productId プロダクトの ID。
 */
export function isProductPagePath(
  pathname: string,
  productId: string,
): boolean {
  return ["", "/done", "/settings"].some((suffix) =>
    isOnScreen(pathname, `/products/${productId}${suffix}`),
  );
}
