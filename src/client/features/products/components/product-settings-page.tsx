import { useCallback, useMemo, useState } from "react";

import { Page } from "@/client/components/page";
import type {
  ProductDetail,
  ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import { DeleteProductSection } from "@/client/features/products/components/delete-product-section";
import { ExtensionSection } from "@/client/features/products/components/extension-section";
import { IssueLabelSection } from "@/client/features/products/components/issue-label-section";
import { ProductNameSection } from "@/client/features/products/components/product-name-section";
import { RepositoriesSection } from "@/client/features/products/components/repositories-section";
import { RunLimitsSection } from "@/client/features/products/components/run-limits-section";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import { useRefreshScheduledChecks } from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import { useSettingsArrival } from "@/client/features/products/hooks/use-settings-arrival";
import { productSettingsTitle } from "@/client/features/products/lib/product-settings-title";
import type { Factory } from "@/shared/api-types";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。プロダクトのページの下の階層の、別の画面である。
 *
 * 見出しは「<名前>の設定」にする(`productSettingsTitle`)。画面の名前(タブのタイトル、「戻る」に覚える名前)を、アプリの「設定」と見分けるため。
 * 「戻る」は、直前の画面か、上の階層のプロダクトのページへ移る。作った直後に開いたときは、プロダクトのページへ移る(`unlinkNextScreen`)。
 * 本文には、節を縦に並べる。名前は先頭の「名前」の節で変え、Issue のラベルの接頭辞は「Issue と PR のラベル」の節で決め、拡張リポジトリは「拡張リポジトリ」の節で結ぶ。削除は最後の「プロダクトの削除」の節で行う。
 * 上の帯には「戻る」だけを置く。⌘K には、「名前を変更」と削除を置く(`useProductActions`)。
 *
 * 開いたときに、設定のファイルを読み直す。「リポジトリ」の節の、設定のファイルがないことの表示を、新しくするため。
 * 読み直しの様子と失敗は、ここには出さない。
 *
 * `focusRepository` は、着いたときにフォーカスを受ける行のリポジトリ(URL の `repository`)。
 * 着手できない理由の文のリンク、ファクトリーの知らせが、解く行を指すために渡す。
 * `factory` は、「実行の上限」の節が、始められない工程を知らせるために読む、ファクトリーの状態。読めていなければ null。
 */
export function ProductSettingsPage({
  product,
  factory,
  scheduledChecks,
  focusRepository,
}: {
  product: ProductDetail;
  factory: Factory | null;
  scheduledChecks: readonly ScheduledCheckRow[];
  focusRepository: string | undefined;
}) {
  // 着いたときにフォーカスを受ける欄。作った直後はリポジトリの登録の欄、⌘K の「名前を変更」で移ってきたときは名前の欄。
  const arrival = useSettingsArrival(product.id);
  // この画面で ⌘K の「名前を変更」を選んだ回数。増えたら、名前の欄へフォーカスを移す。
  const [nameFocusRequests, setNameFocusRequests] = useState(0);
  const requestNameFocus = useCallback(() => {
    setNameFocusRequests((count) => count + 1);
  }, []);
  const actions = useProductActions(product, requestNameFocus);
  const refreshed = useMemo(
    () => [
      {
        id: product.id,
        repositories: product.repositories.map(({ fullName }) => fullName),
      },
    ],
    [product],
  );
  useRefreshScheduledChecks(refreshed);
  return (
    <>
      <Page
        back={{ title: product.name, href: `/products/${product.id}` }}
        title={productSettingsTitle(product.name)}
        commands={actions.commands}
      >
        <ProductNameSection
          product={product}
          focusOnArrival={arrival === "name"}
          focusRequests={nameFocusRequests}
        />
        {/* 後から、検証やエージェントへの指示などの節を、この下に足す。削除の節は、いつも最後に置く。 */}
        <RepositoriesSection
          product={product}
          scheduledChecks={scheduledChecks}
          focusOnArrival={arrival === "repository"}
          focusRepository={focusRepository}
        />
        <IssueLabelSection product={product} />
        <RunLimitsSection product={product} factory={factory} />
        <ExtensionSection product={product} />
        <DeleteProductSection
          onDelete={() => {
            void actions.requestDelete();
          }}
        />
      </Page>
      {actions.dialogs}
    </>
  );
}
