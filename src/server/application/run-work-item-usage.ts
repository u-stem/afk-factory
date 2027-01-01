import type { Run } from "@/server/application/ports/run-repository";
import type { RunSession } from "@/server/application/ports/run-session-repository";
import type { RunStop } from "@/server/application/run-control";
import {
  MS_PER_MINUTE,
  outputTail,
  RunFailure,
  type RunUsage,
  type RunWorkItemDeps,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { BUDGET_USED_UP_DETAIL_PREFIX } from "@/server/domain/run";
import type { RunPlace } from "@/server/domain/run-place";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import { ownerOf } from "@/server/domain/stage-cap";

/**
 * 1つの実行の金額と動いた時間を数えるものを作る。
 *
 * 金額の上限は、直しと PR の本文の分も、主のセッションのほかに持つセッションの分も、合わせて数える。
 * 実行に書く費用は、主のセッションの合計と、ほかのセッションの合計の和である。
 * 主のセッションの分は、実行の費用から、ほかのセッションの合計を引いて、読み戻すときに1回だけ求める。
 * その後は、メモリの値を使う。引き算の丸めの差は、読み戻すたびに、最大でも浮動小数点の1桁である。
 * 数えた値は、変わるたびに実行に書く。セッションの ID は、エージェントが知らせた時点で書く。
 * 主のセッションの ID は、実行に書く。ほかのセッションの ID は、そのセッションの行に書き、主のセッションの ID を変えない。
 * 残りが 0 以下の額や時間をエージェントに渡すと起動の誤りになるので、渡す前に止める。
 * 実行の残りがなければ `RunFailure`、役割の上限(`SessionCap`)の残りがなければ `SessionCapReached` で止める。
 * 実行の残りを先に確かめる。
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
    /** コマンドを動かす場所。流すたびに読む。VM を開く前に作ることがあるため。 */
    readonly place: { readonly current: RunPlace };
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
  // 直しの段が、この実行で使った分の合計。再開した実行は、前の分を引き継ぐ。
  let fixSpent = run.fixStageSpent ?? { costUsd: 0, activeMs: 0 };
  const addToFix = (costUsd: number, ms: number) => {
    fixSpent = {
      costUsd: fixSpent.costUsd + costUsd,
      activeMs: fixSpent.activeMs + ms,
    };
    return { fixStageSpent: fixSpent };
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
        `${BUDGET_USED_UP_DETAIL_PREFIX}${settings.budgetUsd}`,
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
    // 主のセッションは、実行の上限だけで止まる。
    capReached: () => undefined,
    addAgent(outcome) {
      activeMs += outcome.durationMs;
      mainCostUsd = outcome.totalCostUsd ?? mainCostUsd;
      deps.runs.update(run.id, {
        costUsd: mainCostUsd + othersCost(),
        activeMs,
      });
    },
    openSession(role, options = {}) {
      const cap = options.cap ?? {};
      for (const [name, value] of [
        ["budgetUsd", cap.budgetUsd],
        ["timeMs", cap.timeMs],
      ] as const) {
        if (value !== undefined && !Number.isFinite(value)) {
          throw new Error(
            `the ${name} of a session cap must be a finite number: ${value}`,
          );
        }
      }
      const current = (): RunSession =>
        others.get(role) ?? {
          runId: run.id,
          role,
          sessionId: null,
          costUsd: 0,
          settledCostUsd: 0,
          activeMs: 0,
        };
      // 始め直すと、いままでの費用を、終えたセッションの分に移し、セッションの ID を捨てる。行がなければ、移すものがない。
      const existing = others.get(role);
      if (options.fresh === true && existing !== undefined) {
        const restarted = {
          ...existing,
          sessionId: null,
          settledCostUsd: existing.costUsd,
        };
        others.set(role, restarted);
        deps.runSessions.save(restarted);
      }
      // 直前に渡した残りが、セッションの上限で決まっていたか。起動が上限で止まったときに、どちらの上限かを見分ける。
      const bound = { budget: false, time: false };
      return {
        budgetLeft() {
          const left = budgetLeft();
          bound.budget = false;
          if (cap.budgetUsd === undefined) return left;
          const capLeft = cap.budgetUsd - current().costUsd;
          if (capLeft <= 0) {
            throw new SessionCapReached(
              role,
              "budget",
              `${BUDGET_USED_UP_DETAIL_PREFIX}${cap.budgetUsd} for the ${role} session`,
              ownerOf(cap, "budget"),
            );
          }
          bound.budget = capLeft <= left;
          return Math.min(left, capLeft);
        },
        timeLeft() {
          const left = timeLeft();
          bound.time = false;
          if (cap.timeMs === undefined) return left;
          const capLeft = cap.timeMs - current().activeMs;
          if (capLeft <= 0) {
            throw new SessionCapReached(
              role,
              "time",
              `used up the time limit of ${cap.timeMs} ms for the ${role} session`,
              ownerOf(cap, "time"),
            );
          }
          bound.time = capLeft <= left;
          return Math.min(left, capLeft);
        },
        sessionId: () => current().sessionId,
        recordSession(id) {
          const session = { ...current(), sessionId: id };
          others.set(role, session);
          deps.runSessions.save(session);
        },
        capReached(limit) {
          if (!bound[limit]) return undefined;
          return new SessionCapReached(
            role,
            limit,
            limit === "budget"
              ? `the ${role} session stopped at the budget of $${cap.budgetUsd} it was given`
              : `the ${role} session stopped at the time limit of ${cap.timeMs} ms it was given`,
            ownerOf(cap, limit),
          );
        },
        addAgent(outcome) {
          const session = current();
          // いまのセッションの合計で置き換える。終えたセッションの分は、そのまま残す。
          const next = {
            ...session,
            costUsd:
              outcome.totalCostUsd === null
                ? session.costUsd
                : session.settledCostUsd + outcome.totalCostUsd,
            activeMs: session.activeMs + outcome.durationMs,
          };
          activeMs += outcome.durationMs;
          others.set(role, next);
          // 実行の合計と行は、同じトランザクションで書く。別々に書くと、間で止まったときに、再開が同じ分を二重に数える。
          deps.runSessions.saveWithRunTotals(next, {
            costUsd: mainCostUsd + othersCost(),
            activeMs,
          });
        },
      };
    },
    capMain(cap, stage = "fix_findings") {
      for (const [name, value] of [
        ["budgetUsd", cap.budgetUsd],
        ["timeMs", cap.timeMs],
      ] as const) {
        if (!Number.isFinite(value)) {
          throw new Error(
            `the ${name} of a stage cap must be a finite number: ${value}`,
          );
        }
      }
      // 上限は、開いた時点からの、実行の合計の増え分に掛ける。主のセッションの起動の金額と時間に、検証のコマンドが使った時間も、数える。
      // 検証のコマンドは、段の上限では止めない(コマンドの制限時間は、実行の残りである)。段の上限は、次の起動を渡すときに確かめる。
      const startCostUsd = mainCostUsd + othersCost();
      const startMs = activeMs;
      const bound = { budget: false, time: false };
      return {
        budgetLeft() {
          const left = budgetLeft();
          const capLeft =
            cap.budgetUsd - (mainCostUsd + othersCost() - startCostUsd);
          if (capLeft <= 0) {
            throw new SessionCapReached(
              stage,
              "budget",
              `${BUDGET_USED_UP_DETAIL_PREFIX}${cap.budgetUsd} for the stage`,
              ownerOf(cap, "budget"),
            );
          }
          bound.budget = capLeft <= left;
          return Math.min(left, capLeft);
        },
        timeLeft() {
          const left = timeLeft();
          const capLeft = cap.timeMs - (activeMs - startMs);
          if (capLeft <= 0) {
            throw new SessionCapReached(
              stage,
              "time",
              `used up the time limit of ${cap.timeMs} ms for the stage`,
              ownerOf(cap, "time"),
            );
          }
          bound.time = capLeft <= left;
          return Math.min(left, capLeft);
        },
        sessionId: () => sessionId,
        recordSession(id) {
          sessionId = id;
          deps.runs.update(run.id, { sessionId });
        },
        capReached(limit) {
          if (!bound[limit]) return undefined;
          return new SessionCapReached(
            stage,
            limit,
            limit === "budget"
              ? `the stage stopped at the budget of $${cap.budgetUsd} it was given`
              : `the stage stopped at the time limit of ${cap.timeMs} ms it was given`,
            ownerOf(cap, limit),
          );
        },
        addAgent(outcome) {
          activeMs += outcome.durationMs;
          const before = mainCostUsd;
          mainCostUsd = outcome.totalCostUsd ?? mainCostUsd;
          // 直しの合計は、実行の合計と同じ書き込みで足す。間で止まったときに、食い違わないようにするため。
          deps.runs.update(run.id, {
            costUsd: mainCostUsd + othersCost(),
            activeMs,
            ...(stage === "look_at_screens"
              ? {}
              : addToFix(mainCostUsd - before, outcome.durationMs)),
          });
        },
      };
    },
    async runCommand(command, options = {}) {
      input.stop.check();
      const timeoutMs = Math.min(timeLeft(), options.timeoutMs ?? Infinity);
      const startedAt = deps.clock.now().getTime();
      const result = await deps.commands.run(
        input.worktree,
        command,
        timeoutMs,
        input.stop.signal,
        { place: input.place.current, env: options.env },
      );
      const elapsedMs = deps.clock.now().getTime() - startedAt;
      activeMs += elapsedMs;
      deps.runs.update(run.id, {
        activeMs,
        ...(options.forFix === true ? addToFix(0, elapsedMs) : {}),
      });
      // 止めたコマンドと時間切れのコマンドを、setup や検証の失敗と取り違えないようにする。
      input.stop.check();
      timeLeft();
      // VM の失敗は、リポジトリのコマンドの失敗ではないので、エージェントに直させない。
      if (result.sandboxFailed === true) {
        throw new RunFailure("sandbox_failed", outputTail(result.output));
      }
      return result;
    },
  };
}
