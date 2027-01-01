import { describe, expect, test } from "bun:test";

import type { CommandRunner } from "@/server/application/ports/command-runner";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { RunSession } from "@/server/application/ports/run-session-repository";
import { createRunControl } from "@/server/application/run-control";
import {
  MS_PER_MINUTE,
  RunFailure,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { RunPlace } from "@/server/domain/run-place";

const NOW = new Date("2026-12-14T00:00:00.000Z");
const PLACE: RunPlace = { kind: "sandbox", name: "afk-1" };

const REVIEW_SESSION: RunSession = {
  runId: "run-1",
  role: "pre_review",
  sessionId: "review-session",
  costUsd: 0.4,
  settledCostUsd: 0,
  activeMs: 3000,
};

// 使用量を数えるものを、メモリの保存先で作る。`updates` は、実行に書いた変更を、書いた順に持つ。
function setup(
  options: {
    run?: Partial<Run>;
    sessions?: readonly RunSession[];
    budgetUsd?: number;
    timeLimitMinutes?: number;
    /** 時計を読むたびに進む長さ(ミリ秒)。省くと、進まない。 */
    clockStepMs?: number;
    /** コマンドの結果。省くと、出力のない成功。 */
    result?: Awaited<ReturnType<CommandRunner["run"]>>;
  } = {},
) {
  let nowMs = NOW.getTime();
  const commandRuns: {
    command: string;
    timeoutMs: number;
    env: Readonly<Record<string, string>> | undefined;
  }[] = [];
  const places: RunPlace[] = [];
  const updates: RunChanges[] = [];
  const runSessions = createFakeRunSessions(options.sessions, (totals) =>
    updates.push(totals),
  );
  const base = fakeContext(NOW);
  const { deps, run: fakeRun } = base;
  const run = { ...fakeRun, ...options.run };
  const usage = createRunUsage(
    {
      ...deps,
      runs: {
        ...deps.runs,
        update: (_id, changes) => {
          updates.push(changes);
          return true;
        },
      },
      runSessions,
      commands: {
        run: async (_cwd, command, timeoutMs, _signal, { place, env }) => {
          commandRuns.push({ command, timeoutMs, env });
          places.push(place);
          return options.result ?? { ok: true, output: "" };
        },
      },
      clock: {
        now: () => {
          const now = new Date(nowMs);
          nowMs += options.clockStepMs ?? 0;
          return now;
        },
      },
    },
    {
      run,
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        budgetUsd: options.budgetUsd ?? 10,
        timeLimitMinutes: options.timeLimitMinutes ?? 60,
      },
      worktree: "/data/runs/run-1/worktree",
      place: { current: PLACE },
      stop: createRunControl().begin("run-1"),
    },
  );
  return { usage, updates, runSessions, commandRuns, places };
}

// 投げた例外を取り出す。投げなければ、投げなかったことを知らせる値を返す。
function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return "did not throw";
}

const outcome = (totalCostUsd: number | null, durationMs: number) => ({
  totalCostUsd,
  durationMs,
});

describe("createRunUsage of a command", () => {
  test("runs a command at the place of the run", async () => {
    const { usage, places } = setup();

    await usage.runCommand("bun test");

    expect(places).toEqual([PLACE]);
  });

  // コマンドの失敗として返すと、エージェントに、直しようのないものを直させるため。
  test("ends the run when the sandbox fails, and counts the time", async () => {
    const { usage, updates } = setup({
      clockStepMs: 500,
      result: { ok: false, output: "no daemon", sandboxFailed: true },
    });

    const error: unknown = await usage
      .runCommand("bun test")
      .catch((thrown: unknown) => thrown);

    expect(error).toMatchObject({
      kind: "sandbox_failed",
      message: "no daemon",
    });
    expect(updates).toMatchObject([{ activeMs: 500 }]);
  });

  test("gives a command the time left of the run", async () => {
    const { usage, commandRuns } = setup({ timeLimitMinutes: 60 });

    await usage.runCommand("bun test");

    expect(commandRuns).toEqual([
      { command: "bun test", timeoutMs: 60 * MS_PER_MINUTE, env: undefined },
    ]);
  });

  test("gives a command its own time limit and environment", async () => {
    const { usage, commandRuns } = setup({ timeLimitMinutes: 60 });

    await usage.runCommand("bun mutate", { timeoutMs: 1000, env: { A: "1" } });

    expect(commandRuns).toEqual([
      { command: "bun mutate", timeoutMs: 1000, env: { A: "1" } },
    ]);
  });

  test("gives a command the time left when it is shorter than its own limit", async () => {
    const { usage, commandRuns } = setup({ timeLimitMinutes: 1 });

    await usage.runCommand("bun mutate", { timeoutMs: 5 * MS_PER_MINUTE });

    expect(commandRuns[0]?.timeoutMs).toBe(MS_PER_MINUTE);
  });
});

describe("createRunUsage of the main session", () => {
  test("replaces the cost with the total the agent reported", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });

    usage.addAgent(outcome(1.5, 200));

    expect(updates).toEqual([{ costUsd: 1.5, activeMs: 300 }]);
  });

  test("keeps the cost when the agent reported no total", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });

    usage.addAgent(outcome(null, 200));

    expect(updates).toEqual([{ costUsd: 1, activeMs: 300 }]);
  });

  test("writes the session id to the run", () => {
    const { usage, updates } = setup();

    usage.recordSession("main-session");

    expect(updates).toEqual([{ sessionId: "main-session" }]);
  });

  test("starts from the session id of the run", () => {
    const { usage } = setup({ run: { sessionId: "main-session" } });

    expect(usage.sessionId()).toBe("main-session");
  });

  test("leaves the budget left after the cost of the run", () => {
    const { usage } = setup({ run: { costUsd: 4 }, budgetUsd: 10 });

    expect(usage.budgetLeft()).toBe(6);
  });

  test("fails when the budget is used up", () => {
    const { usage } = setup({ run: { costUsd: 10 }, budgetUsd: 10 });

    expect(() => usage.budgetLeft()).toThrow(
      new RunFailure("budget_exceeded", "used up the budget of $10"),
    );
  });

  test("leaves the time left after the active time of the run", () => {
    const { usage } = setup({
      run: { activeMs: 5 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });

    expect(usage.timeLeft()).toBe(55 * MS_PER_MINUTE);
  });

  test("fails when the time is used up", () => {
    const { usage } = setup({
      run: { activeMs: 60 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });

    expect(() => usage.timeLeft()).toThrow(
      new RunFailure("time_exceeded", "used up the time limit of 60 minutes"),
    );
  });
});

describe("createRunUsage of a secondary session", () => {
  test("starts a fresh session", () => {
    const { usage } = setup({ run: { sessionId: "main-session" } });

    expect(usage.openSession("pre_review").sessionId()).toBeNull();
  });

  test("keeps the session id of the run apart from the session id of the secondary session", () => {
    const { usage } = setup({ run: { sessionId: "main-session" } });

    usage.openSession("pre_review").recordSession("review-session");

    expect(usage.sessionId()).toBe("main-session");
  });

  test("does not write the session id of a secondary session to the run", () => {
    const { usage, updates } = setup({ run: { sessionId: "main-session" } });

    usage.openSession("pre_review").recordSession("review-session");

    expect(updates).toEqual([]);
  });

  test("stores the session id of a secondary session as its own row", () => {
    const { usage, runSessions } = setup();

    usage.openSession("pre_review").recordSession("review-session");

    expect(runSessions.rows()).toEqual([
      {
        runId: "run-1",
        role: "pre_review",
        sessionId: "review-session",
        costUsd: 0,
        settledCostUsd: 0,
        activeMs: 0,
      },
    ]);
  });

  test("stores the cost and the time of a secondary session as its own row", () => {
    const { usage, runSessions } = setup();
    const review = usage.openSession("pre_review");
    review.recordSession("review-session");

    review.addAgent(outcome(0.4, 3000));

    expect(runSessions.rows()).toEqual([REVIEW_SESSION]);
  });

  test("stores the time of a session that ended before its id was reported", () => {
    const { usage, runSessions } = setup();

    usage.openSession("pre_review").addAgent(outcome(null, 700));

    expect(runSessions.rows()).toEqual([
      {
        runId: "run-1",
        role: "pre_review",
        sessionId: null,
        costUsd: 0,
        settledCostUsd: 0,
        activeMs: 700,
      },
    ]);
  });

  test("adds the cost and the time of a secondary session to the run", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });

    usage.openSession("pre_review").addAgent(outcome(0.4, 3000));

    expect(updates).toEqual([{ costUsd: 1.4, activeMs: 3100 }]);
  });

  test("replaces the cost of the secondary session by the total it reported", () => {
    const { usage, updates } = setup();
    const review = usage.openSession("pre_review");
    review.addAgent(outcome(0.4, 1000));

    review.addAgent(outcome(0.9, 1000));

    expect(updates.at(-1)).toEqual({ costUsd: 0.9, activeMs: 2000 });
  });

  test("replaces only the share of the main session when it reports a total", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });
    usage.openSession("pre_review").addAgent(outcome(0.5, 1000));

    usage.addAgent(outcome(1.25, 500));

    expect(updates.at(-1)).toEqual({ costUsd: 1.75, activeMs: 1600 });
  });

  test("counts the secondary sessions against the budget of the run", () => {
    const { usage } = setup({ run: { costUsd: 1 }, budgetUsd: 10 });
    usage.openSession("pre_review").addAgent(outcome(2, 0));

    expect(usage.budgetLeft()).toBe(7);
  });

  test("stops the main session when a secondary session used up the budget", () => {
    const { usage } = setup({ run: { costUsd: 1 }, budgetUsd: 3 });
    usage.openSession("pre_review").addAgent(outcome(2, 0));

    expect(() => usage.budgetLeft()).toThrow(
      new RunFailure("budget_exceeded", "used up the budget of $3"),
    );
  });

  test("counts the time of the secondary sessions against the limit of the run", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });
    usage.openSession("pre_review").addAgent(outcome(0, 10 * MS_PER_MINUTE));

    expect(usage.timeLeft()).toBe(50 * MS_PER_MINUTE);
  });

  test("counts the time of the secondary sessions for the commands that follow", async () => {
    const { usage, updates } = setup();
    usage.openSession("pre_review").addAgent(outcome(0, 4000));

    await usage.runCommand("bun test");

    expect(updates.at(-1)).toEqual({ activeMs: 4000 });
  });

  test("reads the main share of a resumed run without the secondary sessions", () => {
    const { usage, updates } = setup({
      run: { costUsd: 1.5, activeMs: 9000 },
      sessions: [{ ...REVIEW_SESSION, costUsd: 0.5 }],
    });

    usage.addAgent(outcome(null, 0));

    expect(updates).toEqual([{ costUsd: 1.5, activeMs: 9000 }]);
  });

  test("keeps the secondary sessions when the main session of a resumed run reports a total", () => {
    const { usage, updates } = setup({
      run: { costUsd: 1.5, activeMs: 9000 },
      sessions: [{ ...REVIEW_SESSION, costUsd: 0.5 }],
    });

    usage.addAgent(outcome(2, 100));

    expect(updates).toEqual([{ costUsd: 2.5, activeMs: 9100 }]);
  });

  test("continues the secondary session of a resumed run", () => {
    const { usage } = setup({ sessions: [REVIEW_SESSION] });

    expect(usage.openSession("pre_review").sessionId()).toBe("review-session");
  });

  test("continues the cost of the secondary session of a resumed run", () => {
    const { usage, updates } = setup({
      run: { costUsd: 0.4, activeMs: 3000 },
      sessions: [REVIEW_SESSION],
    });

    usage.openSession("pre_review").addAgent(outcome(0.7, 1000));

    expect(updates).toEqual([{ costUsd: 0.7, activeMs: 4000 }]);
  });

  test("shares one secondary session between the calls that open the same role", () => {
    const { usage } = setup();
    usage.openSession("pre_review").recordSession("review-session");

    expect(usage.openSession("pre_review").sessionId()).toBe("review-session");
  });
});

describe("createRunUsage with the cap of a secondary session", () => {
  test("leaves the budget of the run when there is no cap", () => {
    const { usage } = setup({ run: { costUsd: 1 }, budgetUsd: 10 });

    expect(usage.openSession("pre_review").budgetLeft()).toBe(9);
  });

  test("leaves the budget of the cap when the cap is smaller than what the run has left", () => {
    const { usage } = setup({ run: { costUsd: 1 }, budgetUsd: 10 });

    expect(
      usage.openSession("pre_review", { cap: { budgetUsd: 2 } }).budgetLeft(),
    ).toBe(2);
  });

  test("leaves the budget of the run when it is smaller than the cap", () => {
    const { usage } = setup({ run: { costUsd: 9 }, budgetUsd: 10 });

    expect(
      usage.openSession("pre_review", { cap: { budgetUsd: 2 } }).budgetLeft(),
    ).toBe(1);
  });

  test("takes the cost the secondary session already used out of its cap", () => {
    const { usage } = setup({
      run: { costUsd: 0.5 },
      sessions: [{ ...REVIEW_SESSION, costUsd: 0.5 }],
      budgetUsd: 10,
    });

    expect(
      usage.openSession("pre_review", { cap: { budgetUsd: 2 } }).budgetLeft(),
    ).toBe(1.5);
  });

  test("throws the cap error when the secondary session used up its own budget", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { cap: { budgetUsd: 0.5 } });
    review.addAgent(outcome(0.5, 0));

    expect(thrown(() => review.budgetLeft())).toEqual(
      new SessionCapReached(
        "pre_review",
        "budget",
        "used up the budget of $0.5 for the pre_review session",
      ),
    );
  });

  test("tells the budget cap apart from the failure of the run", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { cap: { budgetUsd: 0.5 } });
    review.addAgent(outcome(0.5, 0));

    expect(thrown(() => review.budgetLeft())).toBeInstanceOf(SessionCapReached);
  });

  test("names the role and the limit in the budget cap error", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { cap: { budgetUsd: 0.5 } });
    review.addAgent(outcome(0.5, 0));

    expect(thrown(() => review.budgetLeft())).toMatchObject({
      role: "pre_review",
      limit: "budget",
    });
  });

  test("lets the main session go on when a secondary session used up its own budget", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { cap: { budgetUsd: 0.5 } });
    review.addAgent(outcome(0.5, 0));

    expect(usage.budgetLeft()).toBe(9.5);
  });

  test("fails with the budget of the run before the cap when the run used it up", () => {
    const { usage } = setup({ run: { costUsd: 10 }, budgetUsd: 10 });

    expect(
      thrown(() =>
        usage.openSession("pre_review", { cap: { budgetUsd: 2 } }).budgetLeft(),
      ),
    ).toBeInstanceOf(RunFailure);
  });

  test("leaves the time of the run when there is no cap", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });

    expect(usage.openSession("pre_review").timeLeft()).toBe(60 * MS_PER_MINUTE);
  });

  test("leaves the time of the cap when the cap is smaller than what the run has left", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });

    expect(
      usage.openSession("pre_review", { cap: { timeMs: 90_000 } }).timeLeft(),
    ).toBe(90_000);
  });

  test("leaves the time of the run when it is smaller than the cap", () => {
    const { usage } = setup({
      run: { activeMs: 59 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });

    expect(
      usage
        .openSession("pre_review", { cap: { timeMs: 5 * MS_PER_MINUTE } })
        .timeLeft(),
    ).toBe(MS_PER_MINUTE);
  });

  test("takes the time the secondary session already used out of its cap", () => {
    const { usage } = setup({ sessions: [REVIEW_SESSION] });

    expect(
      usage.openSession("pre_review", { cap: { timeMs: 10_000 } }).timeLeft(),
    ).toBe(7000);
  });

  test("throws the cap error when the secondary session used up its own time", () => {
    const { usage } = setup();
    const review = usage.openSession("pre_review", { cap: { timeMs: 1000 } });
    review.addAgent(outcome(0, 1000));

    expect(thrown(() => review.timeLeft())).toMatchObject({
      name: "SessionCapReached",
      role: "pre_review",
      limit: "time",
      message: "used up the time limit of 1000 ms for the pre_review session",
    });
  });

  test("lets the main session go on when a secondary session used up its own time", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });
    const review = usage.openSession("pre_review", { cap: { timeMs: 1000 } });
    review.addAgent(outcome(0, 1000));

    expect(usage.timeLeft()).toBe(60 * MS_PER_MINUTE - 1000);
  });

  test("fails with the time of the run before the cap when the run used it up", () => {
    const { usage } = setup({
      run: { activeMs: 60 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });

    expect(() =>
      usage.openSession("pre_review", { cap: { timeMs: 1000 } }).timeLeft(),
    ).toThrow(
      new RunFailure("time_exceeded", "used up the time limit of 60 minutes"),
    );
  });
});

describe("createRunUsage when a secondary session starts fresh", () => {
  const SPENT: RunSession = {
    ...REVIEW_SESSION,
    costUsd: 0.4,
    settledCostUsd: 0,
    activeMs: 3000,
  };

  test("drops the id of the session", () => {
    const { usage } = setup({ sessions: [SPENT] });

    expect(
      usage.openSession("pre_review", { fresh: true }).sessionId(),
    ).toBeNull();
  });

  test("continues the session when not asked to start fresh", () => {
    const { usage } = setup({ sessions: [SPENT] });

    expect(usage.openSession("pre_review", {}).sessionId()).toBe(
      "review-session",
    );
  });

  test("moves the cost spent so far to the settled cost", () => {
    const { usage, runSessions } = setup({ sessions: [SPENT] });

    usage.openSession("pre_review", { fresh: true });

    expect(runSessions.rows()).toEqual([
      { ...SPENT, sessionId: null, settledCostUsd: 0.4 },
    ]);
  });

  test("adds the total of the new session to the settled cost", () => {
    const { usage, runSessions } = setup({
      run: { costUsd: 0.4, activeMs: 3000 },
      sessions: [SPENT],
    });
    const review = usage.openSession("pre_review", { fresh: true });

    review.addAgent(outcome(0.3, 1000));

    expect(runSessions.rows()).toEqual([
      {
        ...SPENT,
        sessionId: null,
        costUsd: 0.7,
        settledCostUsd: 0.4,
        activeMs: 4000,
      },
    ]);
  });

  test("writes the cost of both sessions to the run", () => {
    const { usage, updates } = setup({
      run: { costUsd: 1.4, activeMs: 3000 },
      sessions: [SPENT],
    });
    const review = usage.openSession("pre_review", { fresh: true });

    review.addAgent(outcome(0.3, 1000));

    expect(updates[0]?.costUsd).toBeCloseTo(1.7, 10);
  });

  test("replaces only the share of the new session when it reports a total again", () => {
    const { usage, runSessions } = setup({ sessions: [SPENT] });
    const review = usage.openSession("pre_review", { fresh: true });
    review.addAgent(outcome(0.3, 1000));

    review.addAgent(outcome(0.5, 1000));

    expect(runSessions.rows()[0]?.costUsd).toBe(0.9);
  });

  test("keeps the cost when the new session reports no total", () => {
    const { usage, runSessions } = setup({ sessions: [SPENT] });
    const review = usage.openSession("pre_review", { fresh: true });

    review.addAgent(outcome(null, 1000));

    expect(runSessions.rows()[0]?.costUsd).toBe(0.4);
  });

  test("counts the settled cost against the cap of the role", () => {
    const { usage } = setup({
      run: { costUsd: 0.4 },
      sessions: [SPENT],
      budgetUsd: 10,
    });
    const review = usage.openSession("pre_review", {
      fresh: true,
      cap: { budgetUsd: 1 },
    });
    review.addAgent(outcome(0.3, 0));

    expect(review.budgetLeft()).toBeCloseTo(0.3, 10);
  });

  test("counts the time spent so far against the cap of the role", () => {
    const { usage } = setup({ sessions: [SPENT] });

    expect(
      usage
        .openSession("pre_review", { fresh: true, cap: { timeMs: 10_000 } })
        .timeLeft(),
    ).toBe(7000);
  });

  test("writes nothing when the role has no session yet", () => {
    const { usage, runSessions } = setup();

    usage.openSession("pre_review", { fresh: true });

    expect(runSessions.rows()).toEqual([]);
  });

  test("leaves the session id of the main session alone", () => {
    const { usage } = setup({
      run: { sessionId: "main-session" },
      sessions: [SPENT],
    });

    usage.openSession("pre_review", { fresh: true });

    expect(usage.sessionId()).toBe("main-session");
  });
});

describe("createRunUsage telling which limit stopped a launch", () => {
  test("blames the cap when the budget handed over was the cap", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { cap: { budgetUsd: 2 } });
    review.budgetLeft();

    expect(review.capReached("budget")).toMatchObject({
      role: "pre_review",
      limit: "budget",
    });
  });

  test("blames the run when the budget handed over was what the run had left", () => {
    const { usage } = setup({ run: { costUsd: 9 }, budgetUsd: 10 });
    const review = usage.openSession("pre_review", { cap: { budgetUsd: 2 } });
    review.budgetLeft();

    expect(review.capReached("budget")).toBeUndefined();
  });

  test("blames the cap when the time handed over was the cap", () => {
    const { usage } = setup();
    const review = usage.openSession("pre_review", { cap: { timeMs: 5000 } });
    review.timeLeft();

    expect(review.capReached("time")).toMatchObject({
      role: "pre_review",
      limit: "time",
    });
  });

  test("blames the run when the time handed over was what the run had left", () => {
    const { usage } = setup({
      run: { activeMs: 59 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });
    const review = usage.openSession("pre_review", {
      cap: { timeMs: 5 * MS_PER_MINUTE },
    });
    review.timeLeft();

    expect(review.capReached("time")).toBeUndefined();
  });

  test("blames nobody when the secondary session has no cap", () => {
    const { usage } = setup();
    const review = usage.openSession("pre_review");
    review.budgetLeft();

    expect(review.capReached("budget")).toBeUndefined();
  });

  test("blames the run for the main session", () => {
    const { usage } = setup();
    usage.budgetLeft();

    expect(usage.capReached("budget")).toBeUndefined();
  });
});

describe("createRunUsage with a cap that is not a number", () => {
  test.each([
    ["not a number budget", { budgetUsd: Number.NaN }],
    ["infinite budget", { budgetUsd: Number.POSITIVE_INFINITY }],
    ["not a number time", { timeMs: Number.NaN }],
    ["infinite time", { timeMs: Number.POSITIVE_INFINITY }],
  ])("refuses to open the session (%s)", (_case, cap) => {
    const { usage } = setup();

    expect(() => usage.openSession("pre_review", { cap })).toThrow(
      "of a session cap must be a finite number",
    );
  });
});

describe("createRunUsage reading back a run with a secondary session", () => {
  // 主のセッションの分は、費用から、ほかのセッションの合計を引いて求める。引き算の丸めは、浮動小数点の1桁を超えない。
  test("writes a total that differs from the stored one by no more than the rounding of the subtraction", () => {
    const stored = 0.1 + 0.2;
    const { usage, updates } = setup({
      run: { costUsd: stored },
      sessions: [{ ...REVIEW_SESSION, costUsd: 0.2 }],
    });

    usage.addAgent(outcome(null, 0));

    expect(
      Math.abs((updates[0]?.costUsd ?? Number.NaN) - stored),
    ).toBeLessThanOrEqual(Number.EPSILON);
  });
});

describe("createRunUsage with the cap of a stage of the main session", () => {
  const CAP = { budgetUsd: 1.5, timeMs: 15 * MS_PER_MINUTE };

  test("leaves the budget of the cap when the cap is smaller than what the run has left", () => {
    const { usage } = setup({ run: { costUsd: 2 } });

    expect(usage.capMain(CAP).budgetLeft()).toBe(1.5);
  });

  test("leaves the budget of the run when it is smaller than the cap", () => {
    const { usage } = setup({ budgetUsd: 3, run: { costUsd: 2 } });

    expect(usage.capMain(CAP).budgetLeft()).toBe(1);
  });

  test("counts only what was used after the cap was opened", () => {
    const { usage } = setup({ run: { costUsd: 4 } });
    const capped = usage.capMain(CAP);

    capped.addAgent(outcome(4.5, 0));

    expect(capped.budgetLeft()).toBe(1);
  });

  test("throws the cap error when the stage used up its budget", () => {
    const { usage } = setup({ run: { costUsd: 4 } });
    const capped = usage.capMain(CAP);
    capped.addAgent(outcome(5.5, 0));

    expect(thrown(() => capped.budgetLeft())).toBeInstanceOf(SessionCapReached);
  });

  test("names the stage in the cap error", () => {
    const { usage } = setup();
    const capped = usage.capMain({ ...CAP, budgetUsd: 0.5 });
    capped.addAgent(outcome(0.5, 0));

    expect(thrown(() => capped.budgetLeft())).toMatchObject({
      role: "fix_findings",
      limit: "budget",
    });
  });

  test("fails with the budget of the run before the cap when the run used it up", () => {
    const { usage } = setup({ budgetUsd: 1, run: { costUsd: 1 } });

    expect(thrown(() => usage.capMain(CAP).budgetLeft())).toBeInstanceOf(
      RunFailure,
    );
  });

  test("leaves the time of the cap when the cap is smaller than what the run has left", () => {
    const { usage } = setup();

    expect(usage.capMain(CAP).timeLeft()).toBe(15 * MS_PER_MINUTE);
  });

  test("counts the time that the agent used after the cap was opened", () => {
    const { usage } = setup();
    const capped = usage.capMain({ ...CAP, timeMs: 10_000 });
    capped.addAgent(outcome(null, 4000));

    expect(capped.timeLeft()).toBe(6000);
  });

  test("throws the cap error when the stage used up its time", () => {
    const { usage } = setup();
    const capped = usage.capMain({ ...CAP, timeMs: 1000 });
    capped.addAgent(outcome(null, 1000));

    expect(thrown(() => capped.timeLeft())).toMatchObject({
      role: "fix_findings",
      limit: "time",
    });
  });

  test("fails with the time of the run before the cap when the run used it up", () => {
    const { usage } = setup({
      timeLimitMinutes: 5,
      run: { activeMs: 5 * MS_PER_MINUTE },
    });

    expect(thrown(() => usage.capMain(CAP).timeLeft())).toBeInstanceOf(
      RunFailure,
    );
  });

  test("blames the cap when the budget handed over was the cap", () => {
    const { usage } = setup();
    const capped = usage.capMain(CAP);
    capped.budgetLeft();

    expect(capped.capReached("budget")).toBeInstanceOf(SessionCapReached);
  });

  test("blames the run when the budget handed over was what the run had left", () => {
    const { usage } = setup({ budgetUsd: 1 });
    const capped = usage.capMain(CAP);
    capped.budgetLeft();

    expect(capped.capReached("budget")).toBeUndefined();
  });

  test("blames the cap when the time handed over was the cap", () => {
    const { usage } = setup();
    const capped = usage.capMain(CAP);
    capped.timeLeft();

    expect(capped.capReached("time")).toBeInstanceOf(SessionCapReached);
  });

  test("shares the session id with the main session", () => {
    const { usage } = setup({ run: { sessionId: "main-session" } });
    const capped = usage.capMain(CAP);
    capped.recordSession("next-session");

    expect(usage.sessionId()).toBe("next-session");
  });

  test("writes the cost that the stage used to the run", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });

    usage.capMain(CAP).addAgent(outcome(1.5, 200));

    expect(updates).toEqual([
      {
        costUsd: 1.5,
        activeMs: 300,
        fixStageSpent: { costUsd: 0.5, activeMs: 200 },
      },
    ]);
  });

  test("does not count the look at the screens as the fix of the findings", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });

    usage.capMain(CAP, "look_at_screens").addAgent(outcome(1.5, 200));

    expect(updates).toEqual([{ costUsd: 1.5, activeMs: 300 }]);
  });

  test("counts a look inside the fix against the fix and the cap around it", () => {
    const { usage, updates } = setup({ run: { costUsd: 1, activeMs: 100 } });
    const fix = usage.capMain(CAP);
    const before = fix.budgetLeft();

    usage.capMain(CAP, "look_in_fix").addAgent(outcome(1.5, 200));

    expect(updates.at(-1)?.fixStageSpent).toEqual({
      costUsd: 0.5,
      activeMs: 200,
    });
    expect(fix.budgetLeft()).toBe(before - 0.5);
  });

  test("adds to what the stage used before the run was resumed", () => {
    const { usage, updates } = setup({
      run: {
        costUsd: 3,
        activeMs: 100,
        fixStageSpent: { costUsd: 2, activeMs: 50 },
      },
    });

    usage.capMain(CAP).addAgent(outcome(3.5, 200));

    expect(updates.at(-1)?.fixStageSpent).toEqual({
      costUsd: 2.5,
      activeMs: 250,
    });
  });

  test("keeps the sum over two launches of the stage", () => {
    const { usage, updates } = setup({ run: { costUsd: 1 } });
    const capped = usage.capMain(CAP);

    capped.addAgent(outcome(1.5, 200));
    capped.addAgent(outcome(2, 300));

    expect(updates.at(-1)?.fixStageSpent).toEqual({
      costUsd: 1,
      activeMs: 500,
    });
  });

  test("adds the time of a command only when it checks the fix", async () => {
    const { usage, updates } = setup({ clockStepMs: 1000 });

    await usage.runCommand("bun test");
    await usage.runCommand("bun test", { forFix: true });

    expect(updates).toEqual([
      { activeMs: 1000 },
      { activeMs: 2000, fixStageSpent: { costUsd: 0, activeMs: 1000 } },
    ]);
  });

  test.each([
    [["budget"], "budget", "run"],
    [["budget"], "time", "stage"],
    [undefined, "budget", "stage"],
  ] as const)(
    "tells who set the cap that stopped it (%p, %s)",
    (runBound, limit, owner) => {
      const { usage } = setup();
      const capped = usage.capMain({ ...CAP, runBound });
      capped.budgetLeft();
      capped.timeLeft();

      expect(capped.capReached(limit)?.owner).toBe(owner);
    },
  );

  test("throws when a cap is not a number", () => {
    const { usage } = setup();

    expect(() => usage.capMain({ ...CAP, budgetUsd: Number.NaN })).toThrow(
      "the budgetUsd of a stage cap must be a finite number",
    );
  });
});
