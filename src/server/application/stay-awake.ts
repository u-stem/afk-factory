import {
  livePausedRuns,
  resumesByItself,
} from "@/server/application/paused-runs";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { ScheduledCheckRoundStore } from "@/server/application/ports/scheduled-check-round-store";
import type {
  AwakeMode,
  SleepGuard,
} from "@/server/application/ports/sleep-guard";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RunControl } from "@/server/application/run-control";
import type {
  StartBlock,
  StartBlocks,
} from "@/server/application/start-blocks";
import {
  classifyIdleReason,
  type StartIdleReason,
  type StartState,
} from "@/server/application/start-state";
import { waitsForStartAfter } from "@/server/domain/start-after";
import type { StartBlockReason } from "@/server/domain/start-blocker";

/**
 * 着手の印の付いた着手待ちのタスクが、この Mac の前で誰かが何かをしなくても進むか。印の理由が増えると、型の検査が落ちる。
 *
 * 真にできるのは、待ちの印(`StartBlocks.setWait`)の理由だけである。確かめの印(`StartBlocks.set`)のあるタスクは、いつも進むとみなさない(`proceedsByItself`)ので、その理由を真にすると、型の検査が落ちる。
 *
 * - `ci_running`: 人が何もしなくても解ける
 * - `predecessor_unmerged`: 人が別の場所から、前のサブタスクの PR をマージすると解ける
 * - `setup_in_progress`: 先の初期設定の PR がマージされると、後の初期設定は要らなくなり、着手しないので、進むとみなさない
 * - `extension_unavailable`: 通信の一時的な失敗なら待てば解けるが、コミットが1つもないときなど、人が直すまで解けないものと見分けられないので、進むとみなさない
 * - `repository_unsynced`: 通信の一時的な失敗なら待てば解けるが、人が直すまで解けないものと見分けられないので、進むとみなさない
 * - 重なりの待ち(`repository_busy`、`pull_request_busy`、`docker_busy`): 相手の実行が動いている間は、`working` で防ぐので、進むとみなさない
 */
const PROCEEDS_BY_ITSELF = {
  missing_config: false,
  invalid_config: false,
  config_present: false,
  setup_in_progress: false,
  extension_denied: false,
  extension_unavailable: false,
  extension_invalid: false,
  investigation_backlog: false,
  predecessor_unmerged: true,
  ci_running: true,
  repository_unsynced: false,
  repository_busy: false,
  pull_request_busy: false,
  docker_busy: false,
  docker_not_ready: false,
  docker_login_missing: false,
  docker_github_login: false,
  not_found: false,
  owner_outside: false,
  no_push: false,
  archived: false,
} as const satisfies Record<StartBlockReason, boolean> &
  Record<StartBlock["reason"], false>;

/**
 * スリープを防ぐ理由を決める。
 *
 * @param input `working` は、実行か点検が進んでいるか。
 *   `keepAwake` は、スリープを防ぐ設定か。
 *   `autoRun` は、自動で着手する設定か。
 *   `idleReason` は、最後の着手の確かめが着手しなかった理由。確かめていないか、最後に着手したなら null。
 *   `startable` は、解けたらこの Mac の前で誰かが何かをしなくても着手か再開に進むタスクの数。
 * @returns スリープを防ぐ設定が切れていれば、いつも null。
 *   入っていて、実行か点検が進んでいれば `working`。
 *   進んでいなくても、自動で着手する設定で、この Mac の前で誰かが何かをしなくても解ける理由で待っていて、進むタスクがあれば `waiting`。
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
  // この Mac の前で誰かが何かをしなくても解ける理由だけを待つ。人の出番の理由は、待っても解けないので防がない。
  return classifyIdleReason(input.idleReason).resolution === "itself"
    ? "waiting"
    : null;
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
  readonly runs: Pick<RunRepository, "findRunning" | "listPaused">;
  readonly control: Pick<RunControl, "hasActive">;
  readonly scheduledChecks: Pick<ScheduledCheckRoundStore, "listAttempts">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly state: Pick<StartState, "lastIdleReason">;
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "listStartCandidates"
  >;
  readonly blocks: Pick<StartBlocks, "get" | "reasonOf">;
  readonly clock: Clock;
}): () => void {
  // 着手待ちのタスクが、着手の印に止められずに、この Mac の前で誰かが何かをしなくても進むか。
  // 待ちの印は、確かめの印を隠す(`StartBlocks.reasonOf`)。待ちが解けても確かめの印で止まるタスクは、進まない。
  function proceedsByItself(workItemId: string): boolean {
    const reason = deps.blocks.reasonOf(workItemId);
    return (
      reason === undefined ||
      (PROCEEDS_BY_ITSELF[reason] && deps.blocks.get(workItemId) === undefined)
    );
  }

  // この Mac の前で誰かが何かをしなくても進むタスクの数。着手の印のあるタスクは、CI の待ちと前のサブタスクのマージの待ちを除いて、印が外れるまで進まないので数えない。
  // 開始日時を待つタスクも数えない。何日も先のことがあり、その間ずっとスリープを防がないため。
  // 一時停止は、利用者が止めたタスクと、人の判断(CI のファイルの変更の承認と、要件と設計の確認)を待つタスクを数えない(`resumesByItself`)。
  function countStartable(): number {
    const now = deps.clock.now();
    const todo = deps.workItems
      .listStartCandidates()
      .filter(
        (candidate) =>
          candidate.status === "todo" &&
          !waitsForStartAfter(candidate.startAfter, now) &&
          proceedsByItself(candidate.id),
      ).length;
    const paused = livePausedRuns({
      runs: deps.runs,
      workItems: deps.workItems,
    }).filter(
      (run) =>
        resumesByItself(run, now) &&
        deps.blocks.reasonOf(run.workItemId) === undefined,
    ).length;
    return todo + paused;
  }

  return () => {
    const settings = deps.settings.get();
    deps.guard.hold(
      awakeMode({
        working:
          deps.runs.findRunning() !== undefined ||
          deps.control.hasActive() ||
          deps.scheduledChecks.listAttempts().some(({ running }) => running),
        keepAwake: settings.keepAwake,
        autoRun: settings.autoRun,
        idleReason: deps.state.lastIdleReason(),
        startable: countStartable(),
      }),
    );
  };
}
