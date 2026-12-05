import { isOnScreen, movedToAnotherScreen } from "@/client/lib/arrival-focus";

// プロダクトのページの、未完了と完了の表示のパスの末尾。設定の画面は、別の画面なので含めない。
const VIEW_SUFFIXES = ["", "/done"] as const;

function isProductViewPath(pathname: string, productId: string): boolean {
  return VIEW_SUFFIXES.some((suffix) =>
    isOnScreen(pathname, `/products/${productId}${suffix}`),
  );
}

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
  return (
    isProductViewPath(pathname, productId) ||
    isOnScreen(pathname, `/products/${productId}/settings`)
  );
}

/**
 * そのプロダクトのページの中で、未完了と完了の表示の間を移るかを決める。末尾の `/` は除いて比べる。
 *
 * 2つの表示は同じ画面で、部品が外れないので、画面が持つダイアログを移り始めに閉じるかを、これで決める。
 * 設定の画面との間は、別の画面へ移るので含めない。
 *
 * @param from 移る前のパス。最初の読み込みでは undefined。
 * @param to 移る先のパス。
 * @param productId プロダクトの ID。
 */
export function movesBetweenProductViews(
  from: string | undefined,
  to: string,
  productId: string,
): boolean {
  return (
    from !== undefined &&
    movedToAnotherScreen(from, to) &&
    isProductViewPath(from, productId) &&
    isProductViewPath(to, productId)
  );
}
