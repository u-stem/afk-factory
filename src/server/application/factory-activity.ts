import type { InFlightWork } from "@/server/application/in-flight-work";
import type { ChildProcesses } from "@/server/application/ports/child-processes";
import type { RunControl } from "@/server/application/run-control";

/** ファクトリーが、今、動いているか。 */
export type FactoryActivity = {
  /** 実行が進行中か。持ち主のタスクがある進行中の実行が、1つでもあれば真。持ち主のタスクがない実行は、数えない。 */
  readonly running: () => boolean;
  /**
   * サーバーが始めたものが、何か動いているか。
   *
   * 実行に加えて、子のプロセスと、始めた仕事(見張りの回、判断、状態を変える API の要求)を見る。
   * 子のプロセスの間の隙間を、動いていないと見誤らないため。
   * 作業として数えないもの(新しい版の見張りと、更新の見張り)は、数えない。
   */
  readonly inFlight: () => boolean;
};

/**
 * ファクトリーが動いているかを答える口を作る。
 *
 * ファクトリーの状態(`Factory.running` と `Factory.inFlight`)と、画面から始めた更新の待ち(`createUpdateRun`)が、同じ答えを使う。
 * 更新の待ちが、状態に出す答えと違う答えで待つと、画面が「動いていない」と示したまま、待ち続けるため。
 *
 * @param deps 実行、タスク、実行の流れ、子のプロセス、始めた仕事を読む口。
 */
export function createFactoryActivity(deps: {
  /** 進行中の実行。`RunRepository` が満たす。 */
  readonly runs: {
    readonly listRunning: () => readonly { readonly workItemId: string }[];
  };
  /** 実行の持ち主のタスクがあるかを知るための読み。`WorkItemRepository` が満たす。 */
  readonly workItems: {
    readonly findById: (id: string) => object | undefined;
  };
  readonly control: Pick<RunControl, "hasActive">;
  readonly processes: ChildProcesses;
  readonly work: Pick<InFlightWork, "count">;
}): FactoryActivity {
  const running = () => {
    const owned = deps.runs
      .listRunning()
      .some((run) => deps.workItems.findById(run.workItemId) !== undefined);
    return owned || deps.control.hasActive();
  };
  return {
    running,
    inFlight: () =>
      running() || deps.processes.activeCount() > 0 || deps.work.count() > 0,
  };
}
