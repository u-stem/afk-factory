import { NameOnly } from "@/server/application/loggable-error";
import type { AgentApiCallRepository } from "@/server/application/ports/agent-api-call-repository";
import type {
  RunLaunchRepository,
  UntotaledLaunch,
} from "@/server/application/ports/run-launch-repository";
import type { RunControl } from "@/server/application/run-control";
import { callTotalsOf } from "@/server/domain/run-cost";

// 1回の見張りで確かめる起動の数の上限。
const LAUNCHES_PER_ROUND = 200;

type LogError = (message: string, error: unknown) => void;

type TotalDeps = {
  readonly apiCalls: Pick<AgentApiCallRepository, "listByLaunch">;
  readonly runLaunches: Pick<RunLaunchRepository, "recordCallTotals">;
};

type RecordDeps = TotalDeps & { readonly logError: LogError };

// 1つの起動を集計して書く。失敗は `onError` に渡し、投げない。
function totalLaunch(
  deps: TotalDeps,
  launch: UntotaledLaunch,
  onError: (error: unknown) => void,
): void {
  try {
    deps.runLaunches.recordCallTotals(
      launch.id,
      callTotalsOf(
        deps.apiCalls.listByLaunch(launch.runId, launch.telemetryKey),
      ),
    );
  } catch (error) {
    onError(error);
  }
}

/**
 * 終わった起動のモデルを呼んだ記録を集計し、起動の記録に書く。書けなくても、投げない。
 *
 * 集計は読むための内訳なので、書けなかったことで、起動の結果や例外を隠さないため。書けなかった起動は、後の穴埋めが拾う。
 * 記録がない起動には、空の集計を書く。毎回調べ直さないため。
 * ログには、実行の ID と、例外の呼び方だけを書く。保存先の例外の文は、行の値を含みうるため。
 *
 * @param deps 記録と起動の保存先と、ログ。
 * @param launch 集計する起動。もう記録を受けないものを渡す。
 */
export function recordCallTotalsOf(
  deps: RecordDeps,
  launch: UntotaledLaunch,
): void {
  totalLaunch(deps, launch, (error) => {
    deps.logError(
      `Failed to record the call totals of a launch of run ${launch.runId}:`,
      new NameOnly(error),
    );
  });
}

/**
 * 1つの実行の、集計をまだ書いていない起動を埋める。投げない。
 *
 * 実行の流れの、最初の起動より前と、最後の起動より後に呼ぶ。動いている起動を、途中で確定させないため。
 *
 * @param deps 記録と起動の保存先と、ログ。
 * @param runId 埋める実行の ID。
 */
export function fillCallTotalsOfRun(
  deps: RecordDeps & {
    readonly runLaunches: Pick<RunLaunchRepository, "listUntotaledOfRun">;
  },
  runId: string,
): void {
  let launches: readonly UntotaledLaunch[];
  try {
    launches = deps.runLaunches.listUntotaledOfRun(runId);
  } catch (error) {
    deps.logError(
      `Failed to look for launches without call totals of run ${runId}:`,
      new NameOnly(error),
    );
    return;
  }
  for (const launch of launches) recordCallTotalsOf(deps, launch);
}

/**
 * すべての実行の、集計をまだ書いていない起動を、少しずつ埋める見張りの1回を作る。
 *
 * 集計を足す前からの起動と、流れの始まりと終わりで埋められなかった起動を拾う。起動の鍵のない起動は、記録と結べないので、拾わない。
 * 流れが動いている実行の起動は、終わっていないかもしれないので飛ばす。流れが終わった後の回で埋める。
 * 1回で確かめる起動は `LAUNCHES_PER_ROUND` までで、続きは次の回が、前の回の終わりから見る。終わりまで見たら、先頭に戻る。書けない起動や、動いている起動が並んでも、後ろの起動に届くようにするため。
 * 起動を1つ書くたびに、ほかの処理に譲る。画面の応答と着手を待たせないため。
 * 同じ起動の失敗は、書けるまで、1回だけログに残す。ログに残さない回も、件数には入れる(`countError`)。
 *
 * @param deps 記録と起動の保存先、実行の流れの登録、ログ。`countError` は、続く失敗を、書かずに数える先。`yieldTurn` は、ほかの処理に譲る。`isStopped` は、見張りを止めたかを答え、真なら途中でやめる。
 * @returns 1回分を流す関数。起動の一覧を読めなければ投げる。
 */
export function createFillCallTotals(
  deps: RecordDeps & {
    readonly runLaunches: Pick<RunLaunchRepository, "listUntotaled">;
    readonly countError: (error: unknown) => void;
    readonly control: Pick<RunControl, "isActive">;
    readonly yieldTurn: () => Promise<void>;
    readonly isStopped: () => boolean;
  },
): () => Promise<void> {
  let afterId = 0;
  const reported = new Set<number>();
  return async () => {
    const launches = deps.runLaunches.listUntotaled({
      afterId,
      limit: LAUNCHES_PER_ROUND,
    });
    for (const launch of launches) {
      if (deps.isStopped()) return;
      afterId = launch.id;
      // 確かめてから書くまでに await を挟まない。間に流れが始まると、動いている起動を確定させうるため。
      if (deps.control.isActive(launch.runId)) continue;
      if (reported.has(launch.id)) {
        totalLaunch(deps, launch, deps.countError);
      } else {
        recordCallTotalsOf(
          {
            ...deps,
            logError: (message, error) => {
              reported.add(launch.id);
              deps.logError(message, error);
            },
          },
          launch,
        );
      }
      await deps.yieldTurn();
    }
    if (launches.length < LAUNCHES_PER_ROUND) afterId = 0;
  };
}
