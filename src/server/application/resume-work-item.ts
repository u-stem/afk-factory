import { findDocument } from "@/server/application/gate-document-records";
import type { Clock } from "@/server/application/ports/clock";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  documentApproved,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";

type ResumeWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_resumable" };

export type ResumeWorkItem = (id: string) => ResumeWorkItemResult;

/**
 * 一時停止のタスクの「再開」を受け付けるユースケースを作る。
 *
 * すぐには再開せず、実行に「再開」を押した時刻を書いて、着手の確かめを促す。
 * 再開するのは着手の確かめで、枠が空いていれば、着手待ちのどのタスクよりも先に再開する(`start-next-work-item.ts`)。
 * 自動進行が切れていても再開するが、自動進行は入れない。
 * 2度押しても、最初に押した時刻を残す。押した順に再開するため。
 * 要件か設計の門で、まだ承認していない文書の実行は、何も書かずに `not_resumable` にする。再開しても、実行が同じ理由で止め直すだけで、
 * 「再開」を押した時刻を書くと、画面の承認の節と、人の出番の知らせと、確認待ちの数から外れてしまうため。承認は、画面の「この要件で進める」「この設計で進める」と、MCP の `approve_document` だけが書く。
 * CI のファイルの変更で止めた実行(`ci_files_changed`)も、人がまだ承認していなければ(`pushAllowedSha` がないか、`heldSha` と違えば)、同じく `not_resumable` にする。
 * 承認していないのに「再開」を押した時刻を書くと、画面は承認したと言ってしまうため。承認は、画面の「承認して進める」と、任せる間の MCP の入口(`approve_workflow_changes`)だけが書く。
 *
 * @param deps タスクと実行と要件と設計の保存先、時刻の ports、受け付けた後に呼ぶ関数。
 * @returns 受け付けたら成功を、タスクがないか消してあれば `not_found` を、一時停止でないか、承認のない文書の門か、承認のない CI のファイルの変更で止まっていれば `not_resumable` を返す関数。
 */
export function createResumeWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listByWorkItem" | "update">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly runRequirements: Pick<RunRequirementsRepository, "findByRun">;
  readonly clock: Clock;
  /** 受け付けた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
}): ResumeWorkItem {
  return (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const [run] = deps.runs.listByWorkItem(id);
    if (item.status !== "paused" || run?.result !== "paused") {
      return { ok: false, reason: "not_resumable" };
    }
    const gated = GATE_DOCUMENT_NAMES.find(
      (document) => GATE_DOCUMENTS[document].reviewReason === run.pauseReason,
    );
    if (gated !== undefined) {
      const recorded = findDocument(deps, gated, run.id);
      if (recorded === undefined || !documentApproved(recorded)) {
        return { ok: false, reason: "not_resumable" };
      }
    }
    if (
      run.pauseReason === "ci_files_changed" &&
      (run.pushAllowedSha === null || run.pushAllowedSha !== run.heldSha)
    ) {
      return { ok: false, reason: "not_resumable" };
    }
    if (run.resumeRequestedAt === null) {
      deps.runs.update(run.id, { resumeRequestedAt: deps.clock.now() });
    }
    deps.onMayStart();
    return { ok: true };
  };
}
