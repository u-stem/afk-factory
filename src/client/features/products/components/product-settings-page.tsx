import { useCallback, useId, useMemo, useState } from "react";

import { Page } from "@/client/components/page";
import {
  SETTING_COLUMN,
  SettingGroup,
} from "@/client/components/setting-group";
import type {
  ProductDetail,
  ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import { DeleteProductGroup } from "@/client/features/products/components/delete-product-group";
import { ExtensionGroup } from "@/client/features/products/components/extension-group";
import { IssueLabelRow } from "@/client/features/products/components/issue-label-row";
import { ProductNameGroup } from "@/client/features/products/components/product-name-group";
import { RepositoriesGroup } from "@/client/features/products/components/repositories-group";
import { RunLimitsRow } from "@/client/features/products/components/run-limits-row";
import { useProductActions } from "@/client/features/products/hooks/use-product-actions";
import { useRefreshScheduledChecks } from "@/client/features/products/hooks/use-refresh-scheduled-checks";
import { useSettingsArrival } from "@/client/features/products/hooks/use-settings-arrival";
import { productSettingsTitle } from "@/client/features/products/lib/product-settings-title";
import { cn } from "@/client/lib/utils";
import type { Factory } from "@/shared/api-types";

/**
 * プロダクトの設定の画面(`/products/$id/settings`)。プロダクトのページの下の階層の、別の画面である。
 *
 * 見出しは「<名前>の設定」にする(`productSettingsTitle`)。画面の名前(タブのタイトル、「戻る」に覚える名前)を、アプリの「設定」と見分けるため。
 * 「戻る」は、直前の画面か、上の階層のプロダクトのページへ移る。作った直後に開いたときは、プロダクトのページへ移る(`unlinkNextScreen`)。
 * 本文には、設定の画面(`/settings`)と同じ箱を縦に並べる。行が少ないので、目次は置かず、1つのページにする。
 * 全体の設定を、このプロダクトだけ変える行は、「全体の設定の上書き」の箱に集める。空の欄が何を使うかを、箱の説明で1回だけ言うため。
 * 上の帯には「戻る」だけを置く。⌘K には、「名前を変更」と削除を置く(`useProductActions`)。
 *
 * 開いたときに、設定のファイルを読み直す。「リポジトリ」の箱の、設定のファイルがないことの表示を、新しくするため。
 * 読み直しの様子と失敗は、ここには出さない。
 *
 * `focusRepository` は、着いたときにフォーカスを受ける行のリポジトリ(URL の `repository`)。
 * 着手できない理由の文のリンク、ファクトリーの知らせが、解く行を指すために渡す。
 * `factory` は、「1回の実行の上限」の行が、始められない工程を知らせるために読む、ファクトリーの状態。読めていなければ null。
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
  const overridesId = useId();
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
        <div className={cn("pt-8", SETTING_COLUMN)}>
          <ProductNameGroup
            product={product}
            focusOnArrival={arrival === "name"}
            focusRequests={nameFocusRequests}
          />
          <RepositoriesGroup
            product={product}
            scheduledChecks={scheduledChecks}
            focusOnArrival={arrival === "repository"}
            focusRepository={focusRepository}
          />
          <ExtensionGroup product={product} />
          <SettingGroup
            title="全体の設定の上書き"
            description="空の欄は、全体の設定の値を使います。"
            descriptionId={overridesId}
          >
            <IssueLabelRow product={product} groupDescriptionId={overridesId} />
            <RunLimitsRow
              product={product}
              factory={factory}
              groupDescriptionId={overridesId}
            />
          </SettingGroup>
          {/* 消す操作を、ほかの設定から離すため、いつも最後に置く。 */}
          <DeleteProductGroup
            onDelete={() => {
              void actions.requestDelete();
            }}
          />
        </div>
      </Page>
      {actions.dialogs}
    </>
  );
}
