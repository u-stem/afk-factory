import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError, notifyUndoable } from "@/client/components/toaster";
import {
  deleteProduct,
  restoreProduct,
} from "@/client/features/products/api/products-api";
import {
  canRetryProductRestore,
  PRODUCT_DELETE_FAILED_MESSAGE,
  productDeletedMessage,
  productRestoreFailureMessage,
} from "@/client/features/products/lib/product-messages";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import {
  createKeyedSingleFlight,
  createSingleFlight,
} from "@/client/lib/single-flight";
import { focusRestoredElement } from "@/client/lib/undo-focus";

type Router = ReturnType<typeof useRouter>;

// 戻している途中のプロダクトは、重ねて戻さない。「元に戻す」は、トーストが消えた後も、別のトーストから押されうるので、モジュールで持つ。
const restoreOnce = createKeyedSingleFlight<string>();

function restoreById(router: Router, id: string): Promise<void> {
  return restoreOnce(id, async () => {
    const result = await restoreProduct(id);
    if (!result.ok) {
      // 名前のぶつかりと、完全に消してあることは、やり直しても戻らない。
      // ほかは、トーストが消えていても、やり直せるようにする。
      notifyError(
        productRestoreFailureMessage(result.reason),
        canRetryProductRestore(result.reason)
          ? () => {
              void restoreById(router, id);
            }
          : undefined,
      );
      return;
    }
    // 読み直しに失敗しても、戻すことはできている。
    await router.invalidate().catch(() => undefined);
    // サイドバーはどの画面にもあるので、今いる画面にかかわらず、戻した項目へ移す。
    // 項目の目印は、app-sidebar.tsx の `data-product-link`。
    // スマホの幅で引き出しが閉じていれば項目がないので、見出しへ移る(focusRestoredElement)。
    focusRestoredElement(`[data-product-link="${CSS.escape(id)}"]`);
  });
}

async function removeById(
  router: Router,
  id: string,
  name: string,
): Promise<void> {
  const result = await deleteProduct(id);
  if (!result.ok) {
    // 失敗したときは、フォーカスが行き場を失っているときだけ、本文の見出しへ移す。
    // 「…」から消したときは、Radix が残っている「…」へフォーカスを返すので、動かさない。
    // 確認のダイアログから消したときは、ダイアログが開く前の要素へ戻すので、動かさない(delete-product-dialog.tsx)。
    // 別のタブなどで消してあれば、読み直す。プロダクトのページが「見つかりません」になり、サイドバーからも消える。
    if (result.reason === "not_found") {
      await router.invalidate().catch(() => undefined);
      focusMainHeadingIfLost();
      return;
    }
    notifyError(PRODUCT_DELETE_FAILED_MESSAGE);
    focusMainHeadingIfLost();
    return;
  }
  // 「戻る」で、消したプロダクトの「見つかりません」の画面へ戻らないよう、履歴を置き換える。
  // 先に読み直すと、今の画面が「見つかりません」に一瞬替わるので、移ってから読み直す。
  // そのプロダクトのページ(どちらのタブでも)にいれば、一覧へ移す。消している間にほかの画面へ移っていたら、その画面から動かさない。
  const path = router.state.location.pathname;
  if (
    isOnScreen(path, `/products/${id}`) ||
    isOnScreen(path, `/products/${id}/settings`)
  ) {
    await router.navigate({ to: "/", replace: true }).catch(() => undefined);
  }
  // サイドバーの一覧(ルートの loader)は、画面の移動では読み直されないので、読み直す。
  // トーストは、読み終えてから出す(docs/ui.md の「画面のデータ」)。
  await router.invalidate().catch(() => undefined);
  notifyUndoable(productDeletedMessage(name), () => {
    void restoreById(router, id);
  });
}

/**
 * プロダクトを消す関数を返す。消したら作業項目の一覧へ移り、「元に戻す」を持つトーストを出す。
 *
 * 確認は、呼ぶ側が出す。属する作業項目があるときだけ、プロダクトのページが確認のダイアログで確かめてから呼ぶ。戻す機会は、トーストの「元に戻す」である。
 *
 * @param product 消すプロダクト。トーストの文に、名前を使う。
 * @returns 消す関数。プロダクトが変わらなければ、同じ関数を返す。
 *   関数は、消し終えて一覧へ移るか、失敗を知らせたら解決する Promise を返す(コマンドパレットが待つため)。
 *   消している途中に呼ばれたら、新しくは消さず、消している途中の Promise を返す。
 */
export function useDeleteProduct(product: {
  readonly id: string;
  readonly name: string;
}): () => Promise<void> {
  const router = useRouter();
  // 消している途中なら、その処理の Promise を返す。部品ごとに1つ持つ。
  const [deleteOnce] = useState(() => createSingleFlight<void>());
  const { id, name } = product;
  return useCallback(
    () => deleteOnce(() => removeById(router, id, name)),
    [deleteOnce, router, id, name],
  );
}
