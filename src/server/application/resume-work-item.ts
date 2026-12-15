import type { Clock } from "@/server/application/ports/clock";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { designApproved } from "@/server/domain/design";

type ResumeWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_resumable" };

export type ResumeWorkItem = (id: string) => ResumeWorkItemResult;

/**
 * 一時停止の作業項目の「再開」を受け付けるユースケースを作る。
 *
 * すぐには再開せず、実行に「再開」を押した時刻を書いて、着手の確かめを促す。
 * 再開するのは着手の確かめで、枠が空いていれば、待機中のどの項目よりも先に再開する(`start-next-work-item.ts`)。
 * 自動進行が切れていても再開するが、自動進行は入れない。
 * 2度押しても、最初に押した時刻を残す。押した順に再開するため。
 * 設計の門で、人がまだ承認していない設計の実行は、何も書かずに `not_resumable` にする。再開しても、実行が同じ理由で止め直すだけで、
 * 「再開」を押した時刻を書くと、画面の承認の節と、人の出番の知らせと、確認待ちの数から外れてしまうため。承認は、画面の「この設計で進める」だけが書く。
 *
 * @param deps 作業項目と実行と設計の保存先、時刻の ports、受け付けた後に呼ぶ関数。
 * @returns 受け付けたら成功を、項目がないか消してあれば `not_found` を、一時停止でないか、承認のない設計の門で止まっていれば `not_resumable` を返す関数。
 */
export function createResumeWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listByWorkItem" | "update">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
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
    if (run.pauseReason === "design_review") {
      const design = deps.runDesigns.findByRun(run.id);
      if (design === undefined || !designApproved(design)) {
        return { ok: false, reason: "not_resumable" };
      }
    }
    if (run.resumeRequestedAt === null) {
      deps.runs.update(run.id, { resumeRequestedAt: deps.clock.now() });
    }
    deps.onMayStart();
    return { ok: true };
  };
}
