import type { Clock } from "@/server/application/ports/clock";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RunControl } from "@/server/application/run-control";
import { isRevision } from "@/server/domain/run";

type PauseWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_pausable" };

export type PauseWorkItem = (id: string) => PauseWorkItemResult;

/**
 * 進行中の作業項目を、利用者の操作で一時停止にするユースケースを作る。
 *
 * 作業項目と実行を1つのトランザクションで一時停止にし、理由と時刻を書いてから、動いている流れを止める。
 * 止められるかを確かめてから止めるまで、await を挟まない。流れが間に失敗を書き始めないようにするため。
 * worktree、ブランチ、セッションは残す。再開したときに、続きから進めるため。
 * push と PR の作成の途中と、失敗を書いている途中(止められない区間)は、一時停止にしない。
 * 修正の実行(確認待ちの PR を直している実行)も、一時停止にしない。中止はできる。
 *
 * @param deps 作業項目と実行の保存先、実行の流れの止め方、時刻の ports。
 * @returns 一時停止にしたら成功を、項目がないか消してあれば `not_found` を、進行中でないか止められない区間の途中なら `not_pausable` を返す関数。
 */
export function createPauseWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly control: Pick<RunControl, "canStop" | "stop">;
  readonly clock: Clock;
}): PauseWorkItem {
  return (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const [run] = deps.runs.listByWorkItem(id);
    if (
      item.status !== "running" ||
      run?.result !== "running" ||
      isRevision(run) ||
      !deps.control.canStop(run.id)
    ) {
      return { ok: false, reason: "not_pausable" };
    }
    const now = deps.clock.now();
    if (
      !deps.workItems.setStatus(id, "running", "paused", {
        at: now,
        actor: "human",
        reason: "pause",
        runId: run.id,
        run: {
          result: "paused",
          pauseReason: "user",
          pausedAt: now,
          resumeAt: null,
          resumeRequestedAt: null,
        },
      })
    ) {
      return { ok: false, reason: "not_pausable" };
    }
    deps.control.stop(run.id);
    return { ok: true };
  };
}
