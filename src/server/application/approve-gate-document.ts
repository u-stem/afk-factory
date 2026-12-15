import { findDocument } from "@/server/application/gate-document-records";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import {
  documentApproved,
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import { workTreeOwnerId } from "@/server/domain/run";

export type ApproveGateDocument = (
  document: GateDocument,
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
 * 人が、要件か設計の門で止めた実行の「この要件で進める」「この設計で進める」を押すユースケースを作る。
 *
 * 文書は、引数で選ぶ(`GateDocument`)。承認の決まりは、要件と設計で同じである。
 * 画面が見せた文書の指紋(`digest`)が、今の文書の指紋と違えば `conflict` にする。見ていない文書を承認させないため。
 * 作業項目が一時停止でないか、実行が文書の門の理由(`requirements_review`、`design_review`)の一時停止でないか、文書の記録がなければ `conflict` にする。
 * 作業のフォルダがなければ `conflict` にする。再開しても `worktree_missing` で失敗するため。
 * 承認と「再開」を押した時刻がすでにあれば、何もせずに成功にする(2回押しても同じ)。
 * 作業のフォルダを確かめた後に、作業項目と実行と文書を読み直してから書く。待つ間に中止か止め直しがあれば `conflict`。
 * 承認したら、承認した指紋と時刻を文書の行に書き(1回だけ)、状態の履歴に理由 `requirements_approved` か `design_approved` で残す(状態は一時停止のまま)。
 * 同じトランザクションで「再開」を押した時刻も書く(押してあれば残す)。着手の確かめが、ほかの再開と同じく再開する。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps 作業項目、実行、要件と設計の保存先、git の ports、実行の場所の置き場、時刻の ports、着手を確かめさせる関数。
 * @returns 文書、作業項目と実行の ID、見せた文書の指紋を受け取り、成功か理由を返す関数。
 */
export function createApproveGateDocument(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly runRequirements: Pick<RunRequirementsRepository, "findByRun">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApproveGateDocument {
  // 作業項目と止めた実行と文書を読み、承認できるかを決める。承認できるなら、実行と、承認済みかを返す。
  function approvable(
    document: GateDocument,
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
      run.pauseReason !== GATE_DOCUMENTS[document].reviewReason
    ) {
      return CONFLICT;
    }
    const recorded = findDocument(deps, document, runId);
    if (recorded === undefined || recorded.digest !== digest) return CONFLICT;
    return { ok: true, run, approved: documentApproved(recorded) };
  }

  return async (document, workItemId, runId, input) => {
    const first = approvable(document, workItemId, runId, input.digest);
    if (!first.ok) return first;
    if (first.approved && first.run.resumeRequestedAt !== null) return OK;
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(first.run));
    if (!(await deps.git.hasWorktree(worktree))) return CONFLICT;
    // 作業のフォルダを確かめて待つ間に、中止、止め直し、ほかの承認が入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    const again = approvable(document, workItemId, runId, input.digest);
    if (!again.ok) return CONFLICT;
    const { run } = again;
    if (again.approved && run.resumeRequestedAt !== null) return OK;
    const now = deps.clock.now();
    // 状態は一時停止のまま、承認と、履歴の1行と、実行の変更を、1つのトランザクションで書く。
    // 承認は、文書の行に1回だけ書く。すでにあれば、承認は書かず、続きの「再開」の記録だけを書く。
    const written = deps.workItems.setStatus(workItemId, "paused", "paused", {
      at: now,
      actor: "human",
      reason: GATE_DOCUMENTS[document].approved,
      runId: run.id,
      run: { resumeRequestedAt: run.resumeRequestedAt ?? now },
      ...(again.approved
        ? {}
        : { approval: { document, digest: input.digest } }),
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
