import { useEffect } from "react";

import { productScreenTitle } from "@/client/features/products/lib/product-page-path";
import { retitleRememberedScreens } from "@/client/hooks/use-back-target";

/**
 * 「戻る」に覚えたプロダクトの画面の名前を、プロダクトの今の名前に付け直す。アプリの枠で1度だけ呼ぶ。
 *
 * 名前を変えて読み直すたびに付け直す。設定の画面で保存してすぐ離れても、ほかのタブで変えても、古い名前が「戻る」に残らないため。
 * 名前を変えた画面ではなく枠で呼ぶのは、ルートの loader が、どの画面にいても読み直されるためである。
 *
 * @param products ルートの loader が読んだ、生きているプロダクトの一覧。
 */
export function useRetitleProductScreens(
  products: readonly { readonly id: string; readonly name: string }[],
): void {
  useEffect(() => {
    retitleRememberedScreens((href) => productScreenTitle(href, products));
  }, [products]);
}
