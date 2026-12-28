import { useRouter } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { notifyError } from "@/client/components/toaster";
import {
  removeRepository,
  type RepositoryRestoreFailure,
  type RepositorySummary,
  restoreRepository,
  type ScheduledCheckRow,
} from "@/client/features/products/api/products-api";
import {
  canRetryRepositoryRestore,
  CHECKS_REMOVED_NOTE,
  REPOSITORY_IN_USE_MESSAGE,
  REPOSITORY_REMOVE_FAILED_MESSAGE,
  repositoryRemovedMessage,
  repositoryRestoreFailureMessage,
} from "@/client/features/products/lib/product-messages";
import { useScreenDialog } from "@/client/hooks/use-shared-dialog";
import {
  createUndoableRemoval,
  type RemovalOutcome,
} from "@/client/lib/undoable-removal";

type RemovalRequest = {
  readonly productId: string;
  readonly repository: RepositorySummary;
  /** 定期の確認の流し方を持つか。外すと一緒に消え、「元に戻す」でも戻らない。 */
  readonly hasScheduledChecks: boolean;
  /** 着手待ちか失敗のタスクが使うことを、利用者が確かめたか。 */
  readonly confirmed: boolean;
  /** サーバーが確かめを求めたときに、使うタスクの数で呼ぶ。 */
  readonly onConfirmRequired: (workItemCount: number) => void;
};

const DECLINED: RemovalOutcome = { ok: false, reason: "declined" };

const removeWithUndo = createUndoableRemoval<
  RemovalRequest,
  RepositoryRestoreFailure
>({
  remove: async ({ productId, repository, confirmed, onConfirmRequired }) => {
    const result = await removeRepository(productId, repository.id, confirmed);
    if (result.ok) return result;
    if (result.reason === "in_use") {
      notifyError(REPOSITORY_IN_USE_MESSAGE);
      return DECLINED;
    }
    if (result.reason === "confirm_required") {
      onConfirmRequired(result.workItemCount);
      return DECLINED;
    }
    return result;
  },
  // ふだんは ID で戻す。ID を持つ前に登録した行だけ、正式な名前で戻す。どちらもサーバーが GitHub に確かめ直す。
  restore: ({ productId, repository }) =>
    restoreRepository(
      productId,
      repository.githubId === null
        ? { fullName: repository.fullName }
        : { githubId: repository.githubId },
    ),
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
  removedNote: ({ hasScheduledChecks }) =>
    hasScheduledChecks ? CHECKS_REMOVED_NOTE : undefined,
  removeFailedMessage: REPOSITORY_REMOVE_FAILED_MESSAGE,
  restoreFailedMessage: repositoryRestoreFailureMessage,
  // 断られたこと(400)と、プロダクトがもうないことは、やり直しても戻らない。
  canRetryRestore: canRetryRepositoryRestore,
  // もう登録してあると断られたとき(400)は、読み直して、その行を一覧に出す。
  reloadsOnRestoreFailure: (reason) => reason === "invalid",
});

/**
 * リポジトリを外す関数と、外す前の確認のダイアログの状態を返す。
 *
 * まず確かめずに外す。外すかはサーバーが決める。
 * 進行中、一時停止、確認待ちのタスクが使うときは、外さずにエラーのトーストで理由を出す。
 * 着手待ちか失敗のタスクだけが使うときは、確認のダイアログを開き、「外す」で確かめた印を付けて送り直す。
 * 外したら、「元に戻す」を持つトーストを出す。「元に戻す」は、同じリポジトリを、GitHub で確かめ直してから登録し直す。
 * 戻したら、戻した行のリンクへフォーカスを移す。
 *
 * @param productId リポジトリが属するプロダクトの ID。
 * @param scheduledChecks プロダクトの定期の確認の行。流し方も消えたことを、トーストで伝えるのに使う。
 * @returns 外す `remove`、ダイアログの開閉 `dialog`、
 *   開いているダイアログが確かめるリポジトリの名前と使うタスクの数 `confirmation`(まだ求められていなければ null)、
 *   ダイアログの「外す」で呼ぶ `confirm`。
 */
export function useRemoveRepository(
  productId: string,
  scheduledChecks: readonly ScheduledCheckRow[],
) {
  const router = useRouter();
  const dialog = useScreenDialog();
  const { setOpen } = dialog;
  const [pending, setPending] = useState<{
    readonly repository: RepositorySummary;
    readonly workItemCount: number;
  } | null>(null);

  const send = useCallback(
    (repository: RepositorySummary, confirmed: boolean) => {
      void removeWithUndo(router, {
        productId,
        repository,
        hasScheduledChecks: scheduledChecks.some(
          (row) => row.repository.id === repository.id && row.setting !== null,
        ),
        confirmed,
        onConfirmRequired: (workItemCount) => {
          setPending({ repository, workItemCount });
          setOpen(true);
        },
      });
    },
    [router, productId, scheduledChecks, setOpen],
  );

  return {
    remove: useCallback(
      (repository: RepositorySummary) => send(repository, false),
      [send],
    ),
    dialog,
    confirmation:
      pending === null
        ? null
        : {
            fullName: pending.repository.fullName,
            workItemCount: pending.workItemCount,
          },
    confirm: () => {
      if (pending !== null) send(pending.repository, true);
    },
  };
}
