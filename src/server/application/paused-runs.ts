import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/**
 * 生きている一時停止の実行を返す。
 *
 * 実行が一時停止でも、作業項目が一時停止でないもの(消した項目、ほかの状態へ移った項目)は除く。
 * そうした実行は、再開しても作業項目を進行中にできないため。
 *
 * @param deps 実行と作業項目の保存先。
 * @returns 一時停止の実行。開始の古い順。
 */
export function livePausedRuns(deps: {
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): readonly Run[] {
  return deps.runs
    .listPaused()
    .filter(
      (run) => deps.workItems.findById(run.workItemId)?.status === "paused",
    );
}
