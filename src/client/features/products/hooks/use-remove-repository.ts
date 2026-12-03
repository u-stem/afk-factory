import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";

import {
  removeRepository,
  type RepositoryRestoreFailure,
  type RepositorySummary,
  restoreRepository,
} from "@/client/features/products/api/products-api";
import {
  canRetryRepositoryRestore,
  REPOSITORY_REMOVE_FAILED_MESSAGE,
  repositoryRemovedMessage,
  repositoryRestoreFailureMessage,
} from "@/client/features/products/lib/product-messages";
import { createUndoableRemoval } from "@/client/lib/undoable-removal";

type ProductRepository = {
  readonly productId: string;
  readonly repository: RepositorySummary;
};

const removeWithUndo = createUndoableRemoval<
  ProductRepository,
  RepositoryRestoreFailure
>({
  remove: ({ productId, repository }) =>
    removeRepository(productId, repository.id),
  restore: ({ productId, repository }) =>
    restoreRepository(productId, repository.fullName),
  removingKey: ({ repository }) => repository.id,
  restoringKey: ({ productId, repository }) =>
    `${productId} ${repository.fullName}`,
  // ほかの画面では、別のプロダクトの同じ名前の行と、取り違えないため。
  listPath: ({ productId }) => `/products/${productId}/settings`,
  // 行の目印は、repositories-section.tsx の `data-repository-link`。
  restoredSelector: ({ repository }) =>
    `[data-repository-link="${CSS.escape(repository.fullName)}"]`,
  removedMessage: ({ repository }) =>
    repositoryRemovedMessage(repository.fullName),
  removeFailedMessage: REPOSITORY_REMOVE_FAILED_MESSAGE,
  restoreFailedMessage: repositoryRestoreFailureMessage,
  // 断られたこと(400)と、プロダクトがもうないことは、やり直しても戻らない。
  canRetryRestore: canRetryRepositoryRestore,
  // もう登録してあると断られたとき(400)は、読み直して、その行を一覧に出す。
  reloadsOnRestoreFailure: (reason) => reason === "invalid",
});

/**
 * リポジトリを外す関数を返す。確認を出さずに外し、「元に戻す」を持つトーストを出す。
 *
 * 「元に戻す」は、同じ正式な `owner/name` を登録し直す。GitHub には問い合わせない。外す前に確かめ済みの値であるため。
 * 戻したら、戻した行のリンクへフォーカスを移す。
 * 外した後のフォーカスは、行の「…」のメニューが、閉じ終えてから入力欄へ移す(repositories-section.tsx)。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @returns 外す関数。同じリポジトリを外している途中に呼ばれたら、何もしない。
 */
export function useRemoveRepository(
  productId: string,
): (repository: RepositorySummary) => void {
  const router = useRouter();
  return useCallback(
    (repository: RepositorySummary) => {
      void removeWithUndo(router, { productId, repository });
    },
    [router, productId],
  );
}
