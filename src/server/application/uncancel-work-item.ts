import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";

type UncancelWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_undoable" };

export type UncancelWorkItem = (id: string) => Promise<UncancelWorkItemResult>;

// 再開したときに、worktree を引き継ぐか。準備を終えていない実行は、再開で準備からやり直すので、worktree が要らない。
// 分け方は、`run-work-item.ts` の再開(`reopen` と `prepare` の選び方)と揃える。
function needsWorktree(run: Run): boolean {
  return run.startSha !== null && run.phase !== "preparing";
}

/**
 * 利用者が中止した作業項目を、中止の前の状態に戻すユースケースを作る。
 *
 * 画面の「元に戻す」が呼ぶ。
 * 進行中か一時停止から中止した項目(今の実行が中止)は、利用者の一時停止に戻す。利用者が「再開」を押せば、続きから進む。
 * そのときは、実行を一時停止に戻し、片付けの予定を、同じトランザクションで消す。
 * 片付けが予定を取り出した後と、worktree がもうないときは、戻さない。再開できない一時停止を作らないため。
 * 失敗から中止した項目(今の実行が失敗)は、失敗に戻す。
 * PR を閉じての中止は、実行が成功のままなので戻さない。
 *
 * @param deps 作業項目と実行の保存先、git の作業場所、実行ごとの場所の置き場、時刻の ports。
 * @returns 戻したら成功を、項目がないか消してあれば `not_found` を、戻せなければ `not_undoable` を返す関数。
 */
export function createUncancelWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行ごとの場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
}): UncancelWorkItem {
  return async (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const [run] = deps.runs.listByWorkItem(id);
    if (
      item.status !== "canceled" ||
      run === undefined ||
      (run.result !== "canceled" && run.result !== "failed")
    ) {
      return { ok: false, reason: "not_undoable" };
    }
    const change: StatusChange = {
      at: deps.clock.now(),
      actor: "human",
      reason: "undo_cancel",
      runId: run.id,
    };
    if (run.result === "failed") {
      return deps.workItems.setStatus(id, "canceled", "failed", change)
        ? { ok: true }
        : { ok: false, reason: "not_undoable" };
    }
    // 確かめた後に片付けが予定を取り出しても、下の書き込みが予定のないことに気づいて断る。
    if (
      needsWorktree(run) &&
      !(await deps.git.hasWorktree(`${deps.dirs.runs}/${run.id}/worktree`))
    ) {
      return { ok: false, reason: "not_undoable" };
    }
    // 一時停止の時刻は、中止が書いた止めた時刻のまま残す。利用の上限の解除の時刻は戻さない。
    return deps.workItems.setStatus(id, "canceled", "paused", {
      ...change,
      run: {
        result: "paused",
        finishedAt: null,
        pauseReason: "user",
        resumeAt: null,
      },
      cleanup: { kind: "forget" },
    })
      ? { ok: true }
      : { ok: false, reason: "not_undoable" };
  };
}
