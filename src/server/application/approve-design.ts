import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import { designApproved } from "@/server/domain/design";
import { workTreeOwnerId } from "@/server/domain/run";

export type ApproveDesign = (
  workItemId: string,
  runId: string,
  input: { readonly digest: string },
) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" }
>;

const OK = { ok: true } as const;
const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;

/**
 * 人が、設計の門で止めた実行の「この設計で進める」を押すユースケースを作る。
 *
 * 画面が見せた設計の指紋(`digest`)が、今の設計の指紋と違えば `conflict` にする。見ていない設計を承認させないため。
 * 作業項目が一時停止でないか、実行が理由 `design_review` の一時停止でないか、設計の記録がなければ `conflict` にする。
 * 作業のフォルダがなければ `conflict` にする。再開しても `worktree_missing` で失敗するため。
 * 承認と「再開」を押した時刻がすでにあれば、何もせずに成功にする(2回押しても同じ)。
 * 作業のフォルダを確かめた後に、作業項目と実行と設計を読み直してから書く。待つ間に中止か止め直しがあれば `conflict`。
 * 承認したら、承認した指紋と時刻を設計の行に書き(1回だけ)、状態の履歴に理由 `design_approved` で残す(状態は一時停止のまま)。
 * 同じトランザクションで「再開」を押した時刻も書く(押してあれば残す)。着手の確かめが、ほかの再開と同じく再開する。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps 作業項目、実行、設計の保存先、git の ports、実行の場所の置き場、時刻の ports、着手を確かめさせる関数。
 * @returns 作業項目と実行の ID、見せた設計の指紋を受け取り、成功か理由を返す関数。
 */
export function createApproveDesign(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApproveDesign {
  // 作業項目と止めた実行と設計を読み、承認できるかを決める。承認できるなら、実行と設計を返す。
  function approvable(
    workItemId: string,
    runId: string,
    digest: string,
  ):
    | {
        readonly ok: true;
        readonly run: Run;
        readonly approved: boolean;
      }
    | { readonly ok: false; readonly reason: "not_found" | "conflict" } {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return NOT_FOUND;
    const run = deps.runs.findById(runId);
    if (run === undefined || run.workItemId !== workItemId) return NOT_FOUND;
    if (
      item.status !== "paused" ||
      run.result !== "paused" ||
      run.pauseReason !== "design_review"
    ) {
      return CONFLICT;
    }
    const design = deps.runDesigns.findByRun(runId);
    if (design === undefined || design.digest !== digest) return CONFLICT;
    return { ok: true, run, approved: designApproved(design) };
  }

  return async (workItemId, runId, input) => {
    const first = approvable(workItemId, runId, input.digest);
    if (!first.ok) return first;
    if (first.approved && first.run.resumeRequestedAt !== null) return OK;
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(first.run));
    if (!(await deps.git.hasWorktree(worktree))) return CONFLICT;
    // 作業のフォルダを確かめて待つ間に、中止、止め直し、ほかの「この設計で進める」が入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    const again = approvable(workItemId, runId, input.digest);
    if (!again.ok) return CONFLICT;
    const { run } = again;
    if (again.approved && run.resumeRequestedAt !== null) return OK;
    const now = deps.clock.now();
    // 状態は一時停止のまま、承認と、履歴の1行と、実行の変更を、1つのトランザクションで書く。
    // 承認は、設計の行に1回だけ書く。すでにあれば、承認は書かず、続きの「再開」の記録だけを書く。
    const written = deps.workItems.setStatus(workItemId, "paused", "paused", {
      at: now,
      actor: "human",
      reason: "design_approved",
      runId: run.id,
      run: { resumeRequestedAt: run.resumeRequestedAt ?? now },
      ...(again.approved ? {} : { designApproval: { digest: input.digest } }),
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
