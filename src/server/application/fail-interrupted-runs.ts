import type { Clock } from "@/server/application/ports/clock";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type FailInterruptedRuns = () => void;

/**
 * サーバーが止まって途中で切れた実行を、失敗にするユースケースを作る。
 *
 * サーバーの起動時に、実行を始める前に1回だけ呼ぶ。
 * 進行中のまま残った実行を `interrupted` の失敗にし、その作業項目を失敗にする。
 * worktree は残す。一時停止から再開できるようになったときに使うため。それまでは、やり直すときに消す。
 *
 * @param deps 実行と作業項目の保存先と、時刻の ports。
 * @returns 進行中の実行を、すべて失敗にする関数。
 */
export function createFailInterruptedRuns(deps: {
  readonly runs: Pick<RunRepository, "listRunning" | "update">;
  readonly workItems: Pick<WorkItemRepository, "setStatus">;
  readonly clock: Clock;
}): FailInterruptedRuns {
  return () => {
    const now = deps.clock.now();
    for (const run of deps.runs.listRunning()) {
      deps.runs.update(run.id, {
        result: "failed",
        failureKind: "interrupted",
        failureDetail: "the factory stopped during the run",
        // 直しの途中で書いた検証の名前は、検証が通らなかった失敗ではないので残さない。
        failedCheck: null,
        finishedAt: now,
      });
      deps.workItems.setStatus(run.workItemId, "running", "failed", {
        at: now,
        actor: "factory",
        reason: "interrupted",
        runId: run.id,
      });
    }
  };
}
