import type { Run } from "@/server/application/ports/run-repository";
import type { RunSession } from "@/server/application/ports/run-session-repository";
import type { RunStop } from "@/server/application/run-control";
import {
  MS_PER_MINUTE,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { SecondarySessionRole } from "@/server/domain/run-session";

/**
 * 1つの実行の金額と動いた時間を数えるものを作る。
 *
 * 金額の上限は、直しと PR の本文の分も、主のセッションのほかに持つセッションの分も、合わせて数える。
 * 実行に書く費用は、主のセッションの合計と、ほかのセッションの合計の和である。
 * 主のセッションの分は、実行の費用から、ほかのセッションの合計を引いて読み戻す。
 * 数えた値は、変わるたびに実行に書く。セッションの ID は、エージェントが知らせた時点で書く。
 * 主のセッションの ID は、実行に書く。ほかのセッションの ID は、そのセッションの行に書き、主のセッションの ID を変えない。
 * 残りが 0 以下の額や時間をエージェントに渡すと起動の誤りになるので、渡す前に止める。
 *
 * @param deps 実行の保存先、ほかのセッションの保存先、コマンド、時刻の ports。
 * @param input `run` は始めたときの実行。`worktree` はコマンドを流すフォルダ。
 *   `stop` は、コマンドに渡す止める合図。
 * @returns 実行の金額と時間を数えるもの。
 */
export function createRunUsage(
  deps: Pick<RunWorkItemDeps, "runs" | "runSessions" | "commands" | "clock">,
  input: {
    readonly run: Run;
    readonly settings: FactorySettings;
    readonly worktree: string;
    readonly stop: RunStop;
  },
): RunUsage {
  const { run, settings } = input;
  // 再開した実行は、前の起動のセッションを、行から引き継ぐ。
  const others = new Map<SecondarySessionRole, RunSession>(
    deps.runSessions.list(run.id).map((session) => [session.role, session]),
  );
  const othersCost = (): number =>
    [...others.values()].reduce((sum, session) => sum + session.costUsd, 0);
  // 主のセッションの合計。起動が知らせた値で置き換える。
  let mainCostUsd = run.costUsd - othersCost();
  let activeMs = run.activeMs;
  let sessionId = run.sessionId;
  const writeTotals = (): void => {
    deps.runs.update(run.id, { costUsd: mainCostUsd + othersCost(), activeMs });
  };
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
  const budgetLeft = (): number => {
    const left = settings.budgetUsd - (mainCostUsd + othersCost());
    if (left <= 0) {
      throw new RunFailure(
        "budget_exceeded",
        `used up the budget of $${settings.budgetUsd}`,
      );
    }
    return left;
  };
  return {
    budgetLeft,
    timeLeft,
    sessionId: () => sessionId,
    recordSession(id) {
      sessionId = id;
      deps.runs.update(run.id, { sessionId });
    },
    addAgent(outcome) {
      activeMs += outcome.durationMs;
      mainCostUsd = outcome.totalCostUsd ?? mainCostUsd;
      writeTotals();
    },
    openSession(role, cap) {
      const current = (): RunSession =>
        others.get(role) ?? {
          runId: run.id,
          role,
          sessionId: null,
          costUsd: 0,
          activeMs: 0,
        };
      return {
        budgetLeft() {
          const left = budgetLeft();
          if (cap?.budgetUsd === undefined) return left;
          const capLeft = cap.budgetUsd - current().costUsd;
          if (capLeft <= 0) {
            throw new RunFailure(
              "budget_exceeded",
              `used up the budget of $${cap.budgetUsd} for the ${role} session`,
            );
          }
          return Math.min(left, capLeft);
        },
        timeLeft() {
          const left = timeLeft();
          if (cap?.timeMs === undefined) return left;
          const capLeft = cap.timeMs - current().activeMs;
          if (capLeft <= 0) {
            throw new RunFailure(
              "time_exceeded",
              `used up the time limit of ${cap.timeMs} ms for the ${role} session`,
            );
          }
          return Math.min(left, capLeft);
        },
        sessionId: () => current().sessionId,
        recordSession(id) {
          const session = { ...current(), sessionId: id };
          others.set(role, session);
          deps.runSessions.save(session);
        },
        addAgent(outcome) {
          const session = current();
          const next = {
            ...session,
            costUsd: outcome.totalCostUsd ?? session.costUsd,
            activeMs: session.activeMs + outcome.durationMs,
          };
          activeMs += outcome.durationMs;
          others.set(role, next);
          // 実行の合計を先に書く。途中で止まっても、実行の費用が、ほかのセッションの行より小さくならないため。
          writeTotals();
          deps.runSessions.save(next);
        },
      };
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
