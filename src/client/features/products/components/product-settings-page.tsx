import { Page } from "@/client/components/page";
import { ProductMark } from "@/client/components/product-mark";
import type { ProductDetail } from "@/client/features/products/api/products-api";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。
 *
 * 見出しはプロダクトの名前で、左に頭文字の印を置く。
 * 上の階層の画面がないので、「戻る」は置かない(スマホの幅では、帯の左に「サイドバーを開く」が出る)。
 */
export function ProductSettingsPage({ product }: { product: ProductDetail }) {
  // ルーターは、同じルートで `params` だけが変わっても、部品を作り直さない。
  // 作り直さないと、入力中の値やダイアログの状態が、別のプロダクトの画面へ持ち越される。
  return <ProductSettingsView key={product.id} product={product} />;
}

function ProductSettingsView({ product }: { product: ProductDetail }) {
  return (
    <Page
      title={product.name}
      leading={<ProductMark name={product.name} size="lg" />}
    />
  );
}
