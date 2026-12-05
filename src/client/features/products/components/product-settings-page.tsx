import { useCallback, useState } from "react";

import { Page } from "@/client/components/page";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { ProductNameSection } from "@/client/features/products/components/product-name-section";
import { RepositoriesSection } from "@/client/features/products/components/repositories-section";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import { useSettingsArrival } from "@/client/features/products/hooks/use-settings-arrival";
import { productSettingsTitle } from "@/client/features/products/lib/product-settings-title";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。プロダクトのページの下の階層の、別の画面である。
 *
 * 見出しは「<名前>の設定」にする(`productSettingsTitle`)。画面の名前(タブのタイトル、「戻る」に覚える名前)を、アプリの「設定」と見分けるため。
 * 「戻る」は、直前の画面か、上の階層のプロダクトのページへ移る。作った直後に開いたときは、プロダクトのページへ移る(`unlinkNextScreen`)。
 * 本文には、節を縦に並べる。名前は、先頭の「名前」の節で変える。
 * 上の帯の右の「…」に、「削除」を置く。⌘K にも、「名前を変更」と削除を置く(`useProductActions`)。
 */
export function ProductSettingsPage({ product }: { product: ProductDetail }) {
  // 着いたときにフォーカスを受ける欄。作った直後はリポジトリの登録の欄、⌘K の「名前を変更」で移ってきたときは名前の欄。
  const arrival = useSettingsArrival(product.id);
  // この画面で ⌘K の「名前を変更」を選んだ回数。増えたら、名前の欄へフォーカスを移す。
  const [nameFocusRequests, setNameFocusRequests] = useState(0);
  const requestNameFocus = useCallback(() => {
    setNameFocusRequests((count) => count + 1);
  }, []);
  const actions = useProductActions(product, requestNameFocus);
  return (
    <>
      <Page
        back={{ title: product.name, href: `/products/${product.id}` }}
        title={productSettingsTitle(product.name)}
        toolbar={actions.menu}
        commands={actions.commands}
      >
        <ProductNameSection
          product={product}
          focusOnArrival={arrival === "name"}
          focusRequests={nameFocusRequests}
        />
        {/* 後から、検証やエージェントへの指示などの節を、この下に足す。 */}
        <RepositoriesSection
          product={product}
          focusOnArrival={arrival === "repository"}
        />
      </Page>
      {actions.dialogs}
    </>
  );
}
