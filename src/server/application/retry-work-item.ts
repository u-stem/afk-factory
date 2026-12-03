import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { canTransition } from "@/server/domain/work-item-status";

type RetryWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_retryable" };

export type RetryWorkItem = (id: string) => Promise<RetryWorkItemResult>;

/**
 * 失敗か中止の作業項目を、待機中に戻すユースケースを作る。
 *
 * 並び順は変えない。次の着手は、最初から流し直す。
 * 先に、最新の実行の worktree が残っていれば消す。消せなければ例外を投げ、状態は変えない。
 *
 * @param deps 作業項目と実行の保存先、git の作業場所、実行ごとの場所の置き場。
 * @returns 戻したら成功を、項目がないか消してあれば `not_found` を、失敗でも中止でもなければ `not_retryable` を返す関数。
 */
export function createRetryWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  /** `runs` は、実行ごとの場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
}): RetryWorkItem {
  return async (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    if (!canTransition(item.status, "todo")) {
      return { ok: false, reason: "not_retryable" };
    }
    // 途中で切れた実行の worktree は、失敗にしても残してある。
    const [latest] = deps.runs.listByWorkItem(id);
    if (latest !== undefined) {
      await deps.git.removeWorktree(
        latest.repository,
        `${deps.dirs.runs}/${latest.id}/worktree`,
        latest.branch,
      );
    }
    // 消している間に状態が変わっていれば、戻さない。
    return deps.workItems.setStatus(id, item.status, "todo")
      ? { ok: true }
      : { ok: false, reason: "not_retryable" };
  };
}
