import { INTERRUPTED_RUN_DETAIL } from "@/server/application/aborted-runs";
import type { Clock } from "@/server/application/ports/clock";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { isRevision, workTreeOwnerId } from "@/server/domain/run";

export type PauseInterruptedRuns = () => void;

/**
 * サーバーが止まって途中になった実行を、一時停止にするユースケースを作る。
 *
 * サーバーの起動時に、着手と PR の見張りを始める前に1回だけ呼ぶ。
 * 進行中のまま残った実行と、その作業項目を、1つのトランザクションで一時停止にし、理由(`factory_stopped`)と時刻を書く。
 * worktree、ブランチ、セッションは残す。再開すれば、続きから進めるため。
 * 自動進行が入っていれば、着手がこの実行を自分で再開する(`autoResumeReadyAtMs`)。再開できるのは、ここで一時停止にした実行だけである。
 * 前の評価の流れを止めた後に呼ぶので、前のプロセスの流れが、同じ実行を動かしている間に再開することはない。
 * 作業項目が既に別の状態へ移っていれば、実行は再開できないので、失敗にする。
 * 進行中のまま残すと、着手が「進行中の実行がある」とみなし、いつまでも次に着手しないため。
 * 失敗にした実行の worktree とブランチは、patch を残さずに、すぐ片付ける予定にする。
 * 修正の実行は、ほかの実行と同じく一時停止にする。失敗にするときも、片付けの予定は足さない。
 * worktree とブランチは、開いた PR を持つ、PR を作った実行のものなので、消さない。
 *
 * @param deps 実行と作業項目の保存先、片付けの予定の保存先、時刻の ports。
 * @returns 進行中の実行を、すべて一時停止にする関数。
 */
export function createPauseInterruptedRuns(deps: {
  readonly runs: Pick<RunRepository, "listRunning" | "update">;
  readonly workItems: Pick<WorkItemRepository, "setStatus">;
  readonly cleanups: Pick<RunCleanupRepository, "schedule">;
  readonly clock: Clock;
}): PauseInterruptedRuns {
  return () => {
    const now = deps.clock.now();
    for (const run of deps.runs.listRunning()) {
      const paused = deps.workItems.setStatus(
        run.workItemId,
        "running",
        "paused",
        {
          at: now,
          actor: "factory",
          reason: "factory_stopped",
          runId: run.id,
          run: {
            result: "paused",
            pauseReason: "factory_stopped",
            pausedAt: now,
            resumeAt: null,
            resumeRequestedAt: null,
          },
        },
      );
      if (paused) continue;
      // 予定を先に足す。失敗を書く前に止まっても、次の起動でまた同じ実行を見て、予定をまとめるだけで済むため。
      // 修正の実行の worktree とブランチは、PR を作った実行のもの。開いた PR の続きに使うので、片付けない。
      if (!isRevision(run)) {
        deps.cleanups.schedule({
          runId: workTreeOwnerId(run),
          repository: run.repository,
          branch: run.branch,
          removeRunFolder: false,
          dueAtMs: now.getTime(),
        });
      }
      // 作業項目が進行中でない実行を一時停止にしても、だれも再開できない。失敗にして、着手を止めないようにする。
      deps.runs.update(run.id, {
        result: "failed",
        failureKind: "agent_error",
        failureDetail: INTERRUPTED_RUN_DETAIL,
        finishedAt: now,
        // 直しの途中で書いた検証の名前は、検証が通らなかった失敗ではないので残さない。
        failedCheck: null,
      });
    }
  };
}
