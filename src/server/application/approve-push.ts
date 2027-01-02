import { type HeldRun, heldRunOf } from "@/server/application/held-ci-files";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { workTreeOwnerId } from "@/server/domain/run";

export type ApprovePush = (
  workItemId: string,
  runId: string,
  input: { readonly head: string; readonly entry: DecisionEntry },
) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" }
>;

const OK = { ok: true } as const;
const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;

/**
 * CI のファイルの変更で止めた実行の、push を許すユースケースを作る。
 *
 * 呼ぶのは、画面の「承認して進める」と、設定の `mcpWorkflowApproval` が入の間の MCP の入口である。
 * 呼ぶ側が読んだコミット(`head`)が、止めたコミットと違えば `conflict` にする。見ていない変更を許させないため。
 * タスクが一時停止でないか、作業のフォルダがなければ `conflict` にする。再開しても `worktree_missing` で失敗するため。
 * すでに同じコミットを許していれば、何もせずに成功にする(2回押しても同じ)。
 * 作業のフォルダを確かめた後に、タスクと実行を読み直してから書く。待つ間に中止か止め直しがあれば `conflict`、ほかの要求が許していれば何もせずに成功にする。
 * 承認したら、承認したコミットと時刻と入口を実行に書き、状態の履歴に理由 `push_approved` で残す(状態は一時停止のまま)。
 * 同じトランザクションで「再開」を押した時刻も書く(押してあれば残す)。着手の確かめが、ほかの再開と同じく再開する。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 * 状態の履歴の行の `actor` は、どの入口でも `human` である。
 *
 * @param deps タスクと実行の保存先、git の ports、実行の場所の置き場、時刻の ports、着手を確かめさせる関数。
 * @returns タスクと実行の ID、読んだコミットと入口を受け取り、成功か理由を返す関数。
 */
export function createApprovePush(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApprovePush {
  // タスクと止めた実行を読み、許せるかを決める。許せるなら、止めた実行を返す。
  function approvable(
    workItemId: string,
    runId: string,
    head: string,
  ):
    | { readonly ok: true; readonly run: HeldRun }
    | { readonly ok: false; readonly reason: "not_found" | "conflict" } {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return NOT_FOUND;
    const held = heldRunOf(deps.runs, workItemId, runId);
    if (!held.ok) return held;
    if (item.status !== "paused" || head !== held.run.heldSha) return CONFLICT;
    return held;
  }

  return async (workItemId, runId, input) => {
    const first = approvable(workItemId, runId, input.head);
    if (!first.ok) return first;
    if (first.run.pushAllowedSha === first.run.heldSha) return OK;
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(first.run));
    if (!(await deps.git.hasWorktree(worktree))) return CONFLICT;
    // 作業のフォルダを確かめて待つ間に、中止、止め直し、ほかの「承認して進める」が入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    const again = approvable(workItemId, runId, input.head);
    if (!again.ok) return CONFLICT;
    const { run } = again;
    if (run.pushAllowedSha === run.heldSha) return OK;
    const now = deps.clock.now();
    // 状態は一時停止のまま、履歴の1行と実行の変更を、1つのトランザクションで書く。
    const written = deps.workItems.setStatus(workItemId, "paused", "paused", {
      at: now,
      actor: "human",
      reason: "push_approved",
      runId: run.id,
      run: {
        pushAllowedSha: run.heldSha,
        pushAllowedAt: now,
        pushAllowedEntry: input.entry,
        resumeRequestedAt: run.resumeRequestedAt ?? now,
      },
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
