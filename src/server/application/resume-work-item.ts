import type { Clock } from "@/server/application/ports/clock";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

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
 *
 * @param deps 作業項目と実行の保存先、時刻の ports、受け付けた後に呼ぶ関数。
 * @returns 受け付けたら成功を、項目がないか消してあれば `not_found` を、一時停止でなければ `not_resumable` を返す関数。
 */
export function createResumeWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listByWorkItem" | "update">;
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
    if (run.resumeRequestedAt === null) {
      deps.runs.update(run.id, { resumeRequestedAt: deps.clock.now() });
    }
    deps.onMayStart();
    return { ok: true };
  };
}
