import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";

import {
  clearProductExtension,
  type ExtensionRestoreFailure,
  type ProductExtension,
  restoreProductExtension,
} from "@/client/features/products/api/products-api";
import {
  canRetryExtensionRestore,
  extensionRemovedMessage,
  extensionRestoreFailureMessage,
  reloadsOnExtensionRestoreFailure,
  REPOSITORY_REMOVE_FAILED_MESSAGE,
} from "@/client/features/products/lib/product-messages";
import { createUndoableRemoval } from "@/client/lib/undoable-removal";

type RemovalRequest = {
  readonly productId: string;
  readonly extension: ProductExtension;
};

const removeWithUndo = createUndoableRemoval<
  RemovalRequest,
  ExtensionRestoreFailure
>({
  remove: async ({ productId, extension }) => {
    const result = await clearProductExtension(productId, extension.githubId);
    // 別のタブで結び直したなどで、外すつもりのものと違うときは、何も外さない。見つからないときと同じに、トーストを出さずに読み直す。
    return !result.ok && result.reason === "changed"
      ? { ok: false, reason: "not_found" }
      : result;
  },
  // 結んだ ID で戻す。結んでいるものがないときだけ結ぶ。サーバーが GitHub に確かめ直す。
  restore: ({ productId, extension }) =>
    restoreProductExtension(productId, extension.githubId),
  removingKey: ({ productId }) => productId,
  restoringKey: ({ productId, extension }) =>
    `${productId} ${extension.githubId}`,
  // ほかの画面では、別のプロダクトの行と、取り違えないため。
  listPath: ({ productId }) => `/products/${productId}/settings`,
  // 行の目印は、extension-section.tsx の `data-extension-link`。
  restoredSelector: () => "[data-extension-link]",
  removedMessage: ({ extension }) =>
    extensionRemovedMessage(extension.fullName),
  removeFailedMessage: REPOSITORY_REMOVE_FAILED_MESSAGE,
  restoreFailedMessage: extensionRestoreFailureMessage,
  // 断られたこと(400)と、プロダクトがもうないことは、やり直しても戻らない。
  canRetryRestore: canRetryExtensionRestore,
  // 断られたとき(別のタブで作業するリポジトリにしたなど)と、別のリポジトリを結んでいたときは、読み直して今の状態を出す。
  reloadsOnRestoreFailure: reloadsOnExtensionRestoreFailure,
});

/**
 * 拡張リポジトリを外す関数を返す。
 *
 * 確認は出さずに外し、「元に戻す」を持つトーストを出す。「元に戻す」は、同じリポジトリを、GitHub で確かめ直してから結び直す。
 * 戻したら、戻した行のリンクへフォーカスを移す。
 *
 * @param productId 拡張リポジトリを持つプロダクトの ID。
 * @returns 外すリポジトリを受け取って外す関数。描画をまたいでも同じものを返す。
 */
export function useClearExtension(productId: string) {
  const router = useRouter();
  return useCallback(
    (extension: ProductExtension) => {
      void removeWithUndo(router, { productId, extension });
    },
    [router, productId],
  );
}
