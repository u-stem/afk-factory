import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  AwakeMode,
  SleepGuard,
} from "@/server/application/ports/sleep-guard";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RunControl } from "@/server/application/run-control";
import type {
  StartIdleReason,
  StartState,
} from "@/server/application/start-state";

// 着手しなかった理由が、この Mac の前で誰かが何かをしなくても解けるか。
// 解けるのは、時間が経つか、人が別の場所から PR を取り込んだとき。
// 理由を足したら、ここで振り分けるまで型検査が通らない。
function resolvesWithoutSomeone(reason: StartIdleReason): boolean {
  switch (reason) {
    case "usage_limited":
    case "usage_threshold":
    case "review_backlog":
    case "gh_timeout":
    case "gh_network":
    case "gh_rate_limited":
    case "gh_unexpected":
      return true;
    case "auto_run_off":
    case "busy":
    case "not_logged_in":
    case "login_expired":
    case "gh_not_logged_in":
    case "leak_scanner_missing":
    case "gh_missing":
    case "gh_token_rejected":
    case "nothing_to_start":
      return false;
  }
}

/**
 * スリープを防ぐ理由を決める。
 *
 * @param input `working` は、実行が進んでいるか。
 *   `keepAwake` は、スリープを防ぐ設定か。
 *   `autoRun` は、自動で着手する設定か。
 *   `idleReason` は、最後の着手の確かめが着手しなかった理由。確かめていないか、最後に着手したなら null。
 *   `startable` は、解けたら着手か再開に進む作業項目の数。
 * @returns スリープを防ぐ設定が切れていれば、いつも null。
 *   入っていて、実行が進んでいれば `working`。
 *   進んでいなくても、自動で着手する設定で、人の手を借りずに解ける理由で待っていて、進む項目があれば `waiting`。
 *   それ以外は、この Mac の前で誰かが何かをするか、することがないので、防がず null。
 */
export function awakeMode(input: {
  readonly working: boolean;
  readonly keepAwake: boolean;
  readonly autoRun: boolean;
  readonly idleReason: StartIdleReason | null;
  readonly startable: number;
}): AwakeMode | null {
  if (!input.keepAwake) return null;
  if (input.working) return "working";
  if (!input.autoRun || input.idleReason === null || input.startable === 0) {
    return null;
  }
  return resolvesWithoutSomeone(input.idleReason) ? "waiting" : null;
}

/**
 * 今の状態から、スリープを防ぐ理由を決め、`SleepGuard` に伝えるユースケースを作る。
 *
 * 状態を読み直して合わせるだけなので、何度呼んでもよい。
 *
 * @param deps 防ぐ仕組みと、決めるのに読む状態。
 * @returns 呼ぶたびに、状態を読み直して `hold` を呼ぶ関数。
 */
export function createKeepAwake(deps: {
  readonly guard: Pick<SleepGuard, "hold">;
  readonly runs: Pick<RunRepository, "findRunning">;
  readonly control: Pick<RunControl, "hasActive">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly state: Pick<StartState, "lastIdleReason">;
  readonly workItems: Pick<WorkItemRepository, "countByStatus">;
}): () => void {
  return () => {
    const settings = deps.settings.get();
    deps.guard.hold(
      awakeMode({
        working:
          deps.runs.findRunning() !== undefined || deps.control.hasActive(),
        keepAwake: settings.keepAwake,
        autoRun: settings.autoRun,
        idleReason: deps.state.lastIdleReason(),
        startable:
          deps.workItems.countByStatus("todo") +
          deps.workItems.countByStatus("paused"),
      }),
    );
  };
}
