import type { Run } from "@/server/application/ports/run-repository";
import type { RunStop } from "@/server/application/run-control";
import {
  MS_PER_MINUTE,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import type { FactorySettings } from "@/server/domain/factory-settings";

/**
 * 1つの実行の金額と動いた時間を数えるものを作る。
 *
 * 金額の上限は、直しと PR の本文の分も合わせて数える。
 * 数えた値は、変わるたびに実行に書く。セッションの ID は、エージェントが知らせた時点で書く。
 * 残りが 0 以下の額や時間をエージェントに渡すと起動の誤りになるので、渡す前に止める。
 *
 * @param deps 実行の保存先、コマンド、時刻の ports。
 * @param input `run` は始めたときの実行。`worktree` はコマンドを流すフォルダ。
 *   `stop` は、コマンドに渡す止める合図。
 * @returns 実行の金額と時間を数えるもの。
 */
export function createRunUsage(
  deps: Pick<RunWorkItemDeps, "runs" | "commands" | "clock">,
  input: {
    readonly run: Run;
    readonly settings: FactorySettings;
    readonly worktree: string;
    readonly stop: RunStop;
  },
): RunUsage {
  const { run, settings } = input;
  let costUsd = run.costUsd;
  let activeMs = run.activeMs;
  let sessionId = run.sessionId;
  const timeLeft = (): number => {
    const left = settings.timeLimitMinutes * MS_PER_MINUTE - activeMs;
    if (left <= 0) {
      throw new RunFailure(
        "time_exceeded",
        `used up the time limit of ${settings.timeLimitMinutes} minutes`,
      );
    }
    return left;
  };
  return {
    budgetLeft() {
      const left = settings.budgetUsd - costUsd;
      if (left <= 0) {
        throw new RunFailure(
          "budget_exceeded",
          `used up the budget of $${settings.budgetUsd}`,
        );
      }
      return left;
    },
    timeLeft,
    sessionId: () => sessionId,
    recordSession(id) {
      sessionId = id;
      deps.runs.update(run.id, { sessionId });
    },
    addAgent(outcome) {
      activeMs += outcome.durationMs;
      costUsd = outcome.totalCostUsd ?? costUsd;
      deps.runs.update(run.id, { costUsd, activeMs });
    },
    addReadOnly(outcome) {
      activeMs += outcome.activeMs;
      costUsd += outcome.costUsd ?? 0;
      sessionId = outcome.sessionId ?? sessionId;
      deps.runs.update(run.id, { costUsd, activeMs, sessionId });
    },
    async runCommand(command) {
      input.stop.check();
      const timeoutMs = timeLeft();
      const startedAt = deps.clock.now().getTime();
      const result = await deps.commands.run(
        input.worktree,
        command,
        timeoutMs,
        input.stop.signal,
      );
      activeMs += deps.clock.now().getTime() - startedAt;
      deps.runs.update(run.id, { activeMs });
      // 止めたコマンドと時間切れのコマンドを、setup や検証の失敗と取り違えないようにする。
      input.stop.check();
      timeLeft();
      return result;
    },
  };
}
