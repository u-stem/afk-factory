import {
  pauseRunningRun,
  type PauseRunningRunDeps,
} from "@/server/application/pause-interrupted-runs";
import type { Clock } from "@/server/application/ports/clock";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunControl } from "@/server/application/run-control";

export type PauseLostRuns = () => void;

/**
 * 流れがないのに進行中のまま残った実行を、一時停止にするユースケースを作る。
 *
 * 実行の流れは、失敗や一時停止を書けないと(保存先の空きがない、鍵が取れないなど)、例外で終わり、実行は進行中のまま残る。
 * そのままでは、枠を使い続け、更新を待たせ、次の着手を止めるので、サーバーを起こし直さずに立て直す。
 * 着手の見張りの回ごとに、着手の確かめより先に呼ぶ。
 * 進行中の実行のうち、流れの登録がない(`RunControl.isActive` が偽の)ものを、起動時と同じ書き方で一時停止にする(`pauseRunningRun`)。
 * 理由も同じ `factory_stopped` なので、自動の再開の回数の上限が、書けないことが続く実行にも効く(`autoResumeReadyAtMs`)。
 * 1回の回で決めてよいのは、実行を進行中にする道が、どれも、書いてから `begin` までの間に await を挟まないためである。
 * 止めた流れと、止められない区間の流れは、`end` を呼ぶまで登録が残るので、触らない。
 * 子のプロセスは止めない。流れは、起こした子の終わりを待ってから終わるためである。
 * 例外は投げない。書けなければ、次の回にまた試し、失敗の記録は、例外の名前が変わったときだけ残す。
 * 保存先の例外の文には、行の値が入ることがあるので、記録には名前だけを書く。
 *
 * @param deps 実行、作業項目、片付けの予定の保存先、実行の流れの登録、時刻と、記録の出し先の ports。
 * @returns 呼ぶたびに、流れのない進行中の実行を一時停止にする関数。
 */
export function createPauseLostRuns(
  deps: PauseRunningRunDeps & {
    readonly runs: Pick<RunRepository, "listRunning" | "update">;
    readonly control: Pick<RunControl, "isActive">;
    readonly clock: Clock;
    readonly log: (message: string) => void;
    readonly logError: (message: string, error: unknown) => void;
    /** 投げられた値を、書かずに数える先。同じ失敗のログを抑えた回でも渡す。 */
    readonly countError: (error: unknown) => void;
  },
): PauseLostRuns {
  // 前の回で書けなかった実行の ID と、その例外の名前。
  let reported: ReadonlyMap<string, string> = new Map();
  // 前の回で、進行中の実行を読めなかった例外の名前。
  let unreadable: string | undefined;

  function lostRuns(): readonly Run[] {
    try {
      const lost = deps.runs
        .listRunning()
        .filter((run) => !deps.control.isActive(run.id));
      unreadable = undefined;
      return lost;
    } catch (error) {
      deps.countError(error);
      const name = errorName(error);
      if (unreadable !== name) {
        deps.logError("Failed to look for runs without a running flow:", name);
      }
      unreadable = name;
      return [];
    }
  }

  return () => {
    const failed = new Map<string, string>();
    for (const run of lostRuns()) {
      try {
        const outcome = pauseRunningRun(deps, run, deps.clock.now());
        deps.log(`Run ${run.id} had no running flow, so it is now ${outcome}`);
      } catch (error) {
        deps.countError(error);
        const name = errorName(error);
        if (reported.get(run.id) !== name) {
          deps.logError(
            `Failed to pause run ${run.id}, which has no running flow:`,
            name,
          );
        }
        failed.set(run.id, name);
      }
    }
    reported = failed;
  };
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "unknown";
}
