import { Page } from "@/client/components/page";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { RepositoriesSection } from "@/client/features/products/components/repositories-section";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import { productSettingsTitle } from "@/client/features/products/lib/product-settings-title";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。プロダクトのページの下の階層の、別の画面である。
 *
 * 見出しは「<名前>の設定」にする(`productSettingsTitle`)。画面の名前(タブのタイトル、「戻る」に覚える名前)を、アプリの「設定」と見分けるため。
 * 「戻る」は、直前の画面か、上の階層のプロダクトのページへ移る。作った直後に開いたときは、プロダクトのページへ移る(`unlinkNextScreen`)。
 * 上の帯の右の「…」に、「名前を変更」と「削除」を置く。⌘K にも、同じ操作を置く(`useProductActions`)。
 * 本文には、節を縦に並べる。今は「リポジトリ」の節だけ。
 */
export function ProductSettingsPage({ product }: { product: ProductDetail }) {
  const actions = useProductActions(product);
  return (
    <>
      <Page
        back={{ title: product.name, href: `/products/${product.id}` }}
        title={productSettingsTitle(product.name)}
        toolbar={actions.menu}
        commands={actions.commands}
      >
        {/* 後から、検証やエージェントへの指示などの節を、この下に足す。 */}
        <RepositoriesSection product={product} />
      </Page>
      {actions.dialogs}
    </>
  );
}
