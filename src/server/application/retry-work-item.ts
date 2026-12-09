import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RunControl } from "@/server/application/run-control";
import { workTreePath } from "@/server/application/run-paths";
import { workTreeOwnerId } from "@/server/domain/run";
import { canTransition } from "@/server/domain/work-item-status";

type RetryWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_retryable" };

/**
 * やり直しを求めた入口。
 *
 * MCP の入口は、結果確認待ちの調査をやり直せない。まだ読まれていない結果を、呼んだ Claude が消し、
 * 結果確認待ちの上限(5件)を、人が読まないまま空けられないようにするため。
 */
export type RetryEntry = "human" | "mcp";

export type RetryWorkItem = (
  id: string,
  entry: RetryEntry,
) => Promise<RetryWorkItemResult>;

/**
 * 失敗か中止の作業項目を、待機中に戻すユースケースを作る。
 *
 * 並び順は変えない。次の着手は、最初から流し直す。
 * 先に、項目のすべての実行の worktree を、残っていれば消す。消せなければ例外を投げ、状態は変えない。
 * 消す実行の片付けの予定は、worktree を消す前に取り出す。消せなければ、予定を戻す。
 * 止めた流れがまだ動いていれば、`not_retryable` を返す。
 * 結果確認待ちの調査は、人の入口(画面、CLI、API)だけがやり直せる。MCP の入口には `not_retryable` を返す。
 *
 * @param deps 作業項目と実行の保存先、git の ports、片付けの予定の保存先、実行の流れ、実行の場所の置き場、時刻の ports。
 * @returns 戻したら成功を、項目がないか消してあれば `not_found` を、失敗でも中止でもないか止めた流れがまだ動いていれば `not_retryable` を返す関数。
 */
export function createRetryWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  readonly cleanups: Pick<RunCleanupRepository, "take" | "schedule">;
  /** 止めた流れが、まだ動いていないかを見る。 */
  readonly control: Pick<RunControl, "isActive">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
}): RetryWorkItem {
  return async (id, entry) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    if (
      !canTransition(item.status, "todo") ||
      (entry === "mcp" && item.status === "reported")
    ) {
      return { ok: false, reason: "not_retryable" };
    }
    const runs = deps.runs.listByWorkItem(id);
    // 中止で止めた流れが、まだ git の手順の途中なら、やり直さない。消した後に、流れが worktree を作り直して残すため。
    if (runs.some((run) => deps.control.isActive(run.id))) {
      return { ok: false, reason: "not_retryable" };
    }
    // 途中で切れた実行や、patch を書けなかった実行の worktree は、失敗にしても残してある。
    // 既に片付けた worktree は、`removeWorktree` が何もしない。
    for (const run of runs) {
      // 消す前に予定を取り出す。消している間に中止を元に戻されても、予定がないので、worktree のない一時停止を作らないため。
      const cleanup = deps.cleanups.take(run.id);
      try {
        await deps.git.removeWorktree(
          run.repository,
          workTreePath(deps.dirs, workTreeOwnerId(run)),
          run.branch,
        );
      } catch (error) {
        // 消せなかった worktree は、後の片付けで消せるよう、予定を戻す。
        if (cleanup !== undefined) deps.cleanups.schedule(cleanup);
        throw error;
      }
    }
    // 消している間に状態が変わっていれば、戻さない。
    return deps.workItems.setStatus(id, item.status, "todo", {
      at: deps.clock.now(),
      actor: "human",
      reason: "retry",
      runId: null,
      // やり直すと新しい PR になる。古い PR への依頼は始められないので、取り下げる。
      withdrawRequests: true,
    })
      ? { ok: true }
      : { ok: false, reason: "not_retryable" };
  };
}
