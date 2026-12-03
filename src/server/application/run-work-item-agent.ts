import type { AgentOutcome } from "@/server/application/ports/agent-runner";
import type { WrittenExtensions } from "@/server/application/ports/extension-store";
import type { Run } from "@/server/application/ports/run-repository";
import {
  type AgentSession,
  RunFailure,
  type RunWorkItemDeps,
} from "@/server/application/run-work-item-context";
import type { FactorySettings } from "@/server/domain/factory-settings";
import type { FailureKind } from "@/server/domain/run";

const FAILURE_KINDS = {
  budget_exceeded: "budget_exceeded",
  timed_out: "time_exceeded",
  usage_limited: "usage_limited",
  error: "agent_error",
} as const satisfies Record<
  Exclude<AgentOutcome["kind"], "completed" | "extension_mismatch">,
  FailureKind
>;

const MS_PER_MINUTE = 60_000;

/**
 * 1つの実行のための、エージェントのセッションを作る。
 *
 * 金額の上限は、直しと PR の本文の分も合わせて数える。
 * エージェントが返す金額はセッションの合計なので、足さずに、最後の値を実行の金額にする。
 * 動いた時間は、起動ごとの時間を足す。
 * 金額、動いた時間、セッションは、起動のたびに実行に書く。
 *
 * @param deps エージェント、実行の保存先、利用の上限の記録先。
 * @param input `run` は始めたときの実行。`cwd` は worktree。`extensions` は書いた拡張。`logFile` はエージェントの出力を追記するファイル。
 * @returns 起動するたびに、同じセッションを続けるもの。
 */
export function createAgentSession(
  deps: Pick<RunWorkItemDeps, "agent" | "runs" | "status">,
  input: {
    readonly run: Run;
    readonly settings: FactorySettings;
    readonly cwd: string;
    readonly extensions: WrittenExtensions;
    readonly logFile: string;
  },
): AgentSession {
  const { run, settings } = input;
  let costUsd = run.costUsd;
  let activeMs = run.activeMs;
  let sessionId = run.sessionId;
  return {
    async run(prompt, jsonSchema) {
      const budgetUsd = settings.budgetUsd - costUsd;
      // 残りが 0 以下の額や時間を渡すと、エージェントの起動の誤りになるので、起動の前に止める。
      if (budgetUsd <= 0) {
        throw new RunFailure(
          "budget_exceeded",
          `used up the budget of $${settings.budgetUsd}`,
        );
      }
      const timeoutMs = settings.timeLimitMinutes * MS_PER_MINUTE - activeMs;
      if (timeoutMs <= 0) {
        throw new RunFailure(
          "time_exceeded",
          `used up the time limit of ${settings.timeLimitMinutes} minutes`,
        );
      }
      const outcome = await deps.agent.run({
        cwd: input.cwd,
        prompt,
        extensionDir: input.extensions.dir,
        expected: input.extensions.expected,
        budgetUsd,
        timeoutMs,
        resumeSessionId: sessionId,
        jsonSchema,
        logFile: input.logFile,
      });
      activeMs += outcome.durationMs;
      sessionId = outcome.sessionId ?? sessionId;
      if (outcome.kind !== "extension_mismatch") {
        costUsd = outcome.totalCostUsd ?? costUsd;
        if (outcome.rateLimit !== null) {
          deps.status.recordRateLimit(outcome.rateLimit);
        }
      }
      deps.runs.update(run.id, { costUsd, activeMs, sessionId });
      if (outcome.kind === "completed") return outcome;
      if (outcome.kind === "extension_mismatch") {
        throw new RunFailure(
          "extension_mismatch",
          outcome.mismatches.join("\n"),
        );
      }
      throw new RunFailure(FAILURE_KINDS[outcome.kind], outcome.detail);
    },
  };
}
