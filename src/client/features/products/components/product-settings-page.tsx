import { Page } from "@/client/components/page";
import { ProductTabs } from "@/client/components/product-tabs";
import type { ProductDetail } from "@/client/features/products/api/products-api";
import { RepositoriesSection } from "@/client/features/products/components/repositories-section";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。
 *
 * 見出しはプロダクトの名前。
 * 見出しの下に、タブ「作業項目」「設定」を置く。この画面は「設定」のタブ。
 * 上の階層の画面がないので、「戻る」は置かない(スマホの幅では、帯の左に「サイドバーを開く」が出る)。
 * 上の帯の「名前を変更」と「…」(削除)と ⌘K の操作は、`useProductActions` が持つ。作業項目のタブにも、同じものを出す。
 * 本文には、節を縦に並べる。今は「リポジトリ」の節だけ。
 * `githubOwners` は、登録した GitHub の owner の名前。リポジトリの節へ渡す。
 */
export function ProductSettingsPage({
  product,
  githubOwners,
}: {
  product: ProductDetail;
  githubOwners: readonly string[];
}) {
  // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
  // 作り直さないと、入力中の値やダイアログの状態が、別のプロダクトの画面へ持ち越される。
  return (
    <ProductSettingsView
      key={product.id}
      product={product}
      githubOwners={githubOwners}
    />
  );
}

function ProductSettingsView({
  product,
  githubOwners,
}: {
  product: ProductDetail;
  githubOwners: readonly string[];
}) {
  const actions = useProductActions(product);

  return (
    <>
      <Page
        title={product.name}
        commands={actions.commands}
        tabs={<ProductTabs productId={product.id} current="settings" />}
        toolbar={actions.toolbar}
      >
        {/* 後から、検証やエージェントへの指示などの節を、この下に足す。 */}
        <RepositoriesSection product={product} githubOwners={githubOwners} />
      </Page>
      {actions.dialogs}
    </>
  );
}
