import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";

import {
  type GithubOwnerSaveFailure,
  type GithubOwnerSummary,
  removeGithubOwner,
  restoreGithubOwner,
} from "@/client/features/settings/api/github-owners-api";
import {
  canRetryGithubOwnerRestore,
  GITHUB_OWNER_REMOVE_FAILED_MESSAGE,
  githubOwnerRemovedMessage,
  githubOwnerRestoreFailureMessage,
} from "@/client/features/settings/lib/github-owner-messages";
import { createUndoableRemoval } from "@/client/lib/undoable-removal";

const removeWithUndo = createUndoableRemoval<
  GithubOwnerSummary,
  GithubOwnerSaveFailure
>({
  remove: (owner) => removeGithubOwner(owner.id),
  restore: restoreGithubOwner,
  removingKey: (owner) => owner.id,
  // 名前は大文字小文字を区別せずに一意なので、鍵もそろえる。
  restoringKey: (owner) => owner.name.toLowerCase(),
  listPath: () => "/settings",
  // 行の目印は、github-owners-section.tsx の `data-github-owner-link`。
  restoredSelector: (owner) =>
    `[data-github-owner-link="${CSS.escape(owner.name)}"]`,
  removedMessage: (owner) => githubOwnerRemovedMessage(owner.name),
  removeFailedMessage: GITHUB_OWNER_REMOVE_FAILED_MESSAGE,
  restoreFailedMessage: githubOwnerRestoreFailureMessage,
  // 断られたこと(登録済み、上限)は、やり直しても戻らない。
  canRetryRestore: canRetryGithubOwnerRestore,
  // 断られたとき(400 の形の誤りと、409 の登録済みと上限)は、読み直して今の一覧を出す。
  // `readFieldErrors` が、400 も 409 も `invalid` にする(github-owners-api.ts)。
  reloadsOnRestoreFailure: (reason) => reason === "invalid",
});

/**
 * GitHub の owner を外す関数を返す。確認を出さずに外し、「元に戻す」を持つトーストを出す。
 *
 * 「元に戻す」は、同じ名前を、外す前の登録の時刻で登録し直す。一覧は登録の順なので、元の位置に戻る。
 * 戻したら、戻した行のリンクへフォーカスを移す。
 * 外した後のフォーカスは、行の「…」のメニューが、閉じ終えてから入力欄へ移す(github-owners-section.tsx)。
 *
 * @returns 外す関数。同じ owner を外している途中に呼ばれたら、何もしない。
 */
export function useRemoveGithubOwner(): (owner: GithubOwnerSummary) => void {
  const router = useRouter();
  return useCallback(
    (owner: GithubOwnerSummary) => {
      void removeWithUndo(router, owner);
    },
    [router],
  );
}
