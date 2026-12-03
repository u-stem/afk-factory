import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";

import { notifyError, notifyUndoable } from "@/client/components/toaster";
import {
  removeRepository,
  type RepositorySummary,
  restoreRepository,
} from "@/client/features/products/api/products-api";
import {
  canRetryRepositoryRestore,
  REPOSITORY_REMOVE_FAILED_MESSAGE,
  repositoryRemovedMessage,
  repositoryRestoreFailureMessage,
} from "@/client/features/products/lib/product-messages";
import { isOnScreen } from "@/client/lib/arrival-focus";
import { createKeyedSingleFlight } from "@/client/lib/single-flight";
import { focusRestoredElement } from "@/client/lib/undo-focus";

type Router = ReturnType<typeof useRouter>;

// 外している途中と、戻している途中のリポジトリは、重ねて動かさない。
// 「元に戻す」は、トーストが消えた後も、別のトーストから押されうるので、モジュールで持つ。
const removeOnce = createKeyedSingleFlight<string>();
const restoreOnce = createKeyedSingleFlight<string>();

// 「元に戻す」を押した後に、フォーカスのある要素を返す。`focusRestoredElement` の `leftAt` に渡す。
// トーストの「元に戻す」(toaster.tsx の undoAction)は、押したボタンを blur してから、渡した関数を呼ぶ。
// sonner は、フォーカスがトーストへ入ったときに、その前の要素を覚えている(リストの onFocus の relatedTarget)。
// blur でフォーカスがトーストから出ると、リストの onBlur の中で、その要素へ同期で focus() を戻す。
// そのため、渡した関数の中で読む activeElement は、押したボタンではなく、sonner が戻した先(外した後なら入力欄)になる。
// ボタンを押した時点(blur の前)に読むと、トーストと一緒に消えるボタンを覚えてしまい、戻した行へ移せない。
function focusLeftByUndo(): Element | null {
  return document.activeElement;
}

function restoreAgain(
  router: Router,
  productId: string,
  fullName: string,
  leftAt: Element | null,
): Promise<void> {
  return restoreOnce(`${productId} ${fullName}`, async () => {
    const result = await restoreRepository(productId, fullName);
    if (!result.ok) {
      // もう登録してあると断られたとき(別のタブで登録し直したなど)は、読み直して、その行を一覧に出す。
      if (result.reason === "invalid") {
        await router.invalidate().catch(() => undefined);
      }
      // 断られたこと(400)と、プロダクトがもうないことは、やり直しても戻らない。
      // ほかは、トーストが消えていても、やり直せるようにする。
      notifyError(
        repositoryRestoreFailureMessage(result),
        canRetryRepositoryRestore(result.reason)
          ? () => {
              void restoreAgain(router, productId, fullName, focusLeftByUndo());
            }
          : undefined,
      );
      return;
    }
    // 読み直しに失敗しても、戻すことはできている。
    await router.invalidate().catch(() => undefined);
    // ほかの画面にいるときは、フォーカスを動かさない。別のプロダクトの同じ名前の行と、取り違えないため。
    if (
      !isOnScreen(
        router.state.location.pathname,
        `/products/${productId}/settings`,
      )
    ) {
      return;
    }
    // 行の目印は、repositories-section.tsx の `data-repository-link`。
    // フォーカスが「元に戻す」を押した後の場所から動いていなければ、戻した行へ移す。
    focusRestoredElement(
      `[data-repository-link="${CSS.escape(fullName)}"]`,
      leftAt,
    );
  });
}

function removeAndNotify(
  router: Router,
  productId: string,
  repository: RepositorySummary,
): Promise<void> {
  return removeOnce(repository.id, async () => {
    const result = await removeRepository(productId, repository.id);
    if (!result.ok && result.reason !== "not_found") {
      notifyError(REPOSITORY_REMOVE_FAILED_MESSAGE);
      return;
    }
    // 見つからないとき(別のタブで外したなど)は、トーストを出さずに読み直す。
    await router.invalidate().catch(() => undefined);
    if (!result.ok) return;
    notifyUndoable(repositoryRemovedMessage(repository.fullName), () => {
      void restoreAgain(
        router,
        productId,
        repository.fullName,
        focusLeftByUndo(),
      );
    });
  });
}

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
      void removeAndNotify(router, productId, repository);
    },
    [router, productId],
  );
}
