import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { RunSession } from "@/server/application/ports/run-session-repository";
import { createRunControl } from "@/server/application/run-control";
import {
  MS_PER_MINUTE,
  RunFailure,
} from "@/server/application/run-work-item-context";
import {
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { createRunUsage } from "@/server/application/run-work-item-usage";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";

const NOW = new Date("2026-12-14T00:00:00.000Z");

const REVIEW_SESSION: RunSession = {
  runId: "run-1",
  role: "pre_review",
  sessionId: "review-session",
  costUsd: 0.4,
  activeMs: 3000,
};

// 使用量を数えるものを、メモリの保存先で作る。`updates` は、実行に書いた変更を、書いた順に持つ。
function setup(
  options: {
    run?: Partial<Run>;
    sessions?: readonly RunSession[];
    budgetUsd?: number;
    timeLimitMinutes?: number;
  } = {},
) {
  const updates: RunChanges[] = [];
  const runSessions = createFakeRunSessions(options.sessions);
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
      commands: { run: async () => ({ ok: true, output: "" }) },
      clock: { now: () => NOW },
    },
    {
      run,
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        budgetUsd: options.budgetUsd ?? 10,
        timeLimitMinutes: options.timeLimitMinutes ?? 60,
      },
      worktree: "/data/runs/run-1/worktree",
      stop: createRunControl().begin("run-1"),
    },
  );
  return { usage, updates, runSessions };
}

const outcome = (totalCostUsd: number | null, durationMs: number) => ({
  totalCostUsd,
  durationMs,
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

    expect(usage.openSession("pre_review", { budgetUsd: 2 }).budgetLeft()).toBe(
      2,
    );
  });

  test("leaves the budget of the run when it is smaller than the cap", () => {
    const { usage } = setup({ run: { costUsd: 9 }, budgetUsd: 10 });

    expect(usage.openSession("pre_review", { budgetUsd: 2 }).budgetLeft()).toBe(
      1,
    );
  });

  test("takes the cost the secondary session already used out of its cap", () => {
    const { usage } = setup({
      run: { costUsd: 0.5 },
      sessions: [{ ...REVIEW_SESSION, costUsd: 0.5 }],
      budgetUsd: 10,
    });

    expect(usage.openSession("pre_review", { budgetUsd: 2 }).budgetLeft()).toBe(
      1.5,
    );
  });

  test("fails when the secondary session used up its own budget", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { budgetUsd: 0.5 });
    review.addAgent(outcome(0.5, 0));

    expect(() => review.budgetLeft()).toThrow(
      new RunFailure(
        "budget_exceeded",
        "used up the budget of $0.5 for the pre_review session",
      ),
    );
  });

  test("lets the main session go on when a secondary session used up its own budget", () => {
    const { usage } = setup({ budgetUsd: 10 });
    const review = usage.openSession("pre_review", { budgetUsd: 0.5 });
    review.addAgent(outcome(0.5, 0));

    expect(usage.budgetLeft()).toBe(9.5);
  });

  test("fails with the budget of the run before the cap when the run used it up", () => {
    const { usage } = setup({ run: { costUsd: 10 }, budgetUsd: 10 });

    expect(() =>
      usage.openSession("pre_review", { budgetUsd: 2 }).budgetLeft(),
    ).toThrow(new RunFailure("budget_exceeded", "used up the budget of $10"));
  });

  test("leaves the time of the run when there is no cap", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });

    expect(usage.openSession("pre_review").timeLeft()).toBe(60 * MS_PER_MINUTE);
  });

  test("leaves the time of the cap when the cap is smaller than what the run has left", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });

    expect(usage.openSession("pre_review", { timeMs: 90_000 }).timeLeft()).toBe(
      90_000,
    );
  });

  test("leaves the time of the run when it is smaller than the cap", () => {
    const { usage } = setup({
      run: { activeMs: 59 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });

    expect(
      usage.openSession("pre_review", { timeMs: 5 * MS_PER_MINUTE }).timeLeft(),
    ).toBe(MS_PER_MINUTE);
  });

  test("takes the time the secondary session already used out of its cap", () => {
    const { usage } = setup({ sessions: [REVIEW_SESSION] });

    expect(usage.openSession("pre_review", { timeMs: 10_000 }).timeLeft()).toBe(
      7000,
    );
  });

  test("fails when the secondary session used up its own time", () => {
    const { usage } = setup();
    const review = usage.openSession("pre_review", { timeMs: 1000 });
    review.addAgent(outcome(0, 1000));

    expect(() => review.timeLeft()).toThrow(
      new RunFailure(
        "time_exceeded",
        "used up the time limit of 1000 ms for the pre_review session",
      ),
    );
  });

  test("lets the main session go on when a secondary session used up its own time", () => {
    const { usage } = setup({ timeLimitMinutes: 60 });
    const review = usage.openSession("pre_review", { timeMs: 1000 });
    review.addAgent(outcome(0, 1000));

    expect(usage.timeLeft()).toBe(60 * MS_PER_MINUTE - 1000);
  });

  test("fails with the time of the run before the cap when the run used it up", () => {
    const { usage } = setup({
      run: { activeMs: 60 * MS_PER_MINUTE },
      timeLimitMinutes: 60,
    });

    expect(() =>
      usage.openSession("pre_review", { timeMs: 1000 }).timeLeft(),
    ).toThrow(
      new RunFailure("time_exceeded", "used up the time limit of 60 minutes"),
    );
  });
});
