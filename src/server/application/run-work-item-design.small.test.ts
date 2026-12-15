import { describe, expect, test } from "bun:test";

import type { RunSession } from "@/server/application/ports/run-session-repository";
import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  GateReached,
  type RunContext,
  RunFailure,
  type SecondarySessionOptions,
  SessionCapReached,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeRunDesigns,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import {
  designBeforeImplementing,
  holdForDesignReview,
} from "@/server/application/run-work-item-design";
import { DESIGN_LIMITS, type RunDesign } from "@/server/domain/design";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { RunPhase } from "@/server/domain/run";
import type { SecondarySessionRole } from "@/server/domain/run-session";

const NOW = new Date("2026-12-14T09:00:00.000Z");

const DESIGN = {
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: [],
};

// 完了した起動の結果。中身は使わない。
const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: { ok: true },
  durationMs: 0,
  rateLimit: null,
} as const;

type Options = {
  /** 実行の金額の残り(米ドル)。省くと、十分。 */
  readonly budgetLeft?: number;
  readonly timeLeft?: number;
  readonly existing?: RunDesign;
  readonly roleRow?: RunSession;
  /** 設計を頼む起動ごとの答え。省くと、形に沿った設計を返す。 */
  readonly answers?: readonly (
    { readonly structured: unknown } | { readonly throws: Error }
  )[];
  readonly readThrows?: Error;
  /** 設計を頼む起動が、役割の行に足す金額と時間。 */
  readonly spend?: { readonly costUsd: number; readonly activeMs: number };
  /** 読む起動が知らせる、作業のフォルダの外を読んだ数。省くと、確かめが得られなかった起動になる。 */
  readonly outside?: number;
};

function setUp(options: Options = {}) {
  const designs = createFakeRunDesigns(
    options.existing === undefined ? [] : [options.existing],
  );
  const sessions = createFakeRunSessions(
    options.roleRow === undefined ? [] : [options.roleRow],
  );
  const calls: string[] = [];
  const opened: {
    role: SecondarySessionRole;
    options: SecondarySessionOptions | undefined;
  }[] = [];
  const prompts: string[] = [];
  const schemas: string[] = [];
  const phases: RunPhase[] = [];
  const logged: string[] = [];
  let ask = 0;
  const session: AgentSession = {
    work: () => {
      throw new Error("the design must not call work");
    },
    read: async (prompt, readableFiles) => {
      calls.push(readableFiles === undefined ? "read" : "read with files");
      prompts.push(prompt);
      opened.at(-1)?.options?.onReadAudit?.(
        options.outside === undefined
          ? undefined
          : {
              reads: 1,
              matched: 1,
              outside: options.outside,
              unconfirmed: 0,
              unknown: 0,
            },
      );
      if (options.readThrows !== undefined) throw options.readThrows;
      return COMPLETED;
    },
    answer: async (prompt, schema) => {
      calls.push("answer");
      prompts.push(prompt);
      schemas.push(schema);
      const planned = options.answers?.[ask] ?? { structured: { ok: true } };
      ask += 1;
      if ("throws" in planned) throw planned.throws;
      if (options.spend !== undefined) {
        const row = sessions.rows()[0];
        sessions.save({
          runId: "run-1",
          role: "design",
          sessionId: "s",
          settledCostUsd: row?.settledCostUsd ?? 0,
          costUsd: (row?.costUsd ?? 0) + options.spend.costUsd,
          activeMs: (row?.activeMs ?? 0) + options.spend.activeMs,
        });
      }
      return { ...COMPLETED, structuredOutput: planned.structured };
    },
  };
  const base = fakeContext(NOW);
  const context: RunContext = {
    ...base,
    usage: {
      ...base.usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => options.timeLeft ?? 100 * 60_000,
    },
    secondarySession: (role, sessionOptions) => {
      opened.push({ role, options: sessionOptions });
      return session;
    },
    deps: {
      ...base.deps,
      runs: {
        ...base.deps.runs,
        update: (_id, changes) => {
          if (changes.phase !== undefined) phases.push(changes.phase);
          return true;
        },
      },
      runSessions: sessions,
      runDesigns: designs,
      designFormat: {
        jsonSchema: '{"type":"object"}',
        parse: (value) =>
          value !== null &&
          typeof value === "object" &&
          "ok" in value &&
          value.ok === true
            ? DESIGN
            : undefined,
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  };
  return {
    run: () => designBeforeImplementing(context),
    hold: (pattern: FlowPattern) => holdForDesignReview(context, pattern),
    designs,
    sessions,
    calls,
    opened,
    prompts,
    schemas,
    phases,
    logged,
  };
}

describe("designBeforeImplementing", () => {
  test("records the design that the agent wrote", async () => {
    const world = setUp({ spend: { costUsd: 0.4, activeMs: 3000 } });

    await world.run();

    expect(world.designs.rows().get("run-1")).toEqual({
      ...DESIGN,
      runId: "run-1",
      digest: "digest of Add a search box",
      approvedAt: null,
      approvedDigest: null,
      costUsd: 0.4,
      activeMs: 3000,
      createdAt: NOW,
    });
  });

  test("puts the run in the designing phase", async () => {
    const world = setUp();

    await world.run();

    expect(world.phases).toEqual(["designing"]);
  });

  test("reads first, and then asks for the design in the shape", async () => {
    const world = setUp();

    await world.run();

    expect(world.calls).toEqual(["read", "answer"]);
  });

  test("gives the agent the schema of the design", async () => {
    const world = setUp();

    await world.run();

    expect(world.schemas).toEqual(['{"type":"object"}']);
  });

  test("opens a fresh session of the design role", async () => {
    const world = setUp();

    await world.run();

    expect(world.opened.map((one) => [one.role, one.options?.fresh])).toEqual([
      ["design", true],
    ]);
  });

  test("hands the item to the agent in the prompt of the design", async () => {
    const world = setUp();

    await world.run();

    expect(world.prompts[0]).toContain("Add search");
  });

  test("caps the design by the limits of the design", async () => {
    const world = setUp();

    await world.run();

    expect(world.opened[0]?.options?.cap).toEqual({
      budgetUsd: DESIGN_LIMITS.capUsd,
      timeMs: DESIGN_LIMITS.capMs,
    });
  });

  test("narrows the cap to what the run keeps beyond the reserve", async () => {
    const world = setUp({ budgetLeft: DESIGN_LIMITS.reserveUsd + 1 });

    await world.run();

    expect(world.opened[0]?.options?.cap?.budgetUsd).toBe(1);
  });

  test("counts what an earlier start of the design spent against the cap", async () => {
    const world = setUp({
      roleRow: {
        runId: "run-1",
        role: "design",
        sessionId: "old",
        costUsd: 1.5,
        settledCostUsd: 0,
        activeMs: 60_000,
      },
    });

    await world.run();

    expect(world.opened[0]?.options?.cap).toEqual({
      budgetUsd: DESIGN_LIMITS.capUsd,
      timeMs: DESIGN_LIMITS.capMs,
    });
  });

  test("does nothing when the run already has a design", async () => {
    const existing: RunDesign = {
      ...DESIGN,
      runId: "run-1",
      digest: "d",
      costUsd: 0,
      activeMs: 0,
      createdAt: NOW,
      approvedAt: null,
      approvedDigest: null,
    };
    const world = setUp({ existing });

    await world.run();

    expect([world.opened, world.phases]).toEqual([[], []]);
  });

  test("asks once more when the first answer is not in the shape", async () => {
    const world = setUp({
      answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
    });

    await world.run();

    expect(world.calls).toEqual(["read", "answer", "answer"]);
  });

  test("says in the second request that the first answer was not in the shape", async () => {
    const world = setUp({
      answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
    });

    await world.run();

    expect(world.prompts.at(-1)).toContain("決まった形ではありませんでした");
  });

  test("records the design of the second answer", async () => {
    const world = setUp({
      answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
    });

    await world.run();

    expect(world.designs.rows().get("run-1")?.summary).toBe("Add a search box");
  });

  test("fails with no_design when two answers are not in the shape", async () => {
    const world = setUp({
      answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
    });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure).toEqual(
      new RunFailure("no_design", "the agent wrote no valid design"),
    );
  });

  test("records nothing when two answers are not in the shape", async () => {
    const world = setUp({
      answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
    });
    await world.run().catch(() => undefined);

    expect(world.designs.rows().size).toBe(0);
  });

  test("lets the failure of the agent through as it is", async () => {
    const failure = new RunFailure("agent_error", "the agent failed");
    const world = setUp({ readThrows: failure });

    expect(await world.run().catch((error: unknown) => error)).toBe(failure);
  });

  test("lets the cap of the design through", async () => {
    const cap = new SessionCapReached("design", "budget", "cap");
    const world = setUp({ answers: [{ throws: cap }] });

    expect(await world.run().catch((error: unknown) => error)).toBe(cap);
  });

  test("lets a stop through", async () => {
    const stopped = new RunStopped();
    const world = setUp({ answers: [{ throws: stopped }] });

    expect(await world.run().catch((error: unknown) => error)).toBe(stopped);
  });

  test("lets the usage limit through", async () => {
    const limit = new UsageLimitReached(null);
    const world = setUp({ readThrows: limit });

    expect(await world.run().catch((error: unknown) => error)).toBe(limit);
  });

  test("fails with budget_exceeded when the run keeps no more than the reserve of money", async () => {
    const world = setUp({ budgetLeft: DESIGN_LIMITS.reserveUsd });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure instanceof RunFailure && failure.kind).toBe(
      "budget_exceeded",
    );
  });

  test("fails with time_exceeded when the run keeps no more than the reserve of time", async () => {
    const world = setUp({ timeLeft: DESIGN_LIMITS.reserveMs });

    const failure = await world.run().catch((error: unknown) => error);

    expect(failure instanceof RunFailure && failure.kind).toBe("time_exceeded");
  });

  test("does not start the agent when the run keeps too little", async () => {
    const world = setUp({ budgetLeft: DESIGN_LIMITS.reserveUsd });
    await world.run().catch(() => undefined);

    expect(world.opened).toEqual([]);
  });

  test("logs the count of reads outside the worktree, and not where they were", async () => {
    const world = setUp({ outside: 2 });

    await world.run();

    expect(world.logged).toEqual([
      "The design of run run-1 read outside the worktree: 2",
    ]);
  });

  test("logs nothing when no read was outside the worktree", async () => {
    const world = setUp({ outside: 0 });

    await world.run();

    expect(world.logged).toEqual([]);
  });
});

describe("holdForDesignReview", () => {
  const RECORDED: RunDesign = {
    ...DESIGN,
    runId: "run-1",
    digest: "d1",
    costUsd: 0,
    activeMs: 0,
    createdAt: NOW,
    approvedAt: null,
    approvedDigest: null,
  };

  test("stops with the reason of the gate when nobody approved the design", () => {
    const world = setUp({ existing: RECORDED });

    expect(() => world.hold("design_first")).toThrow(
      new GateReached("design_review"),
    );
  });

  test("stops when the approval was for another text of the design", () => {
    const world = setUp({
      existing: { ...RECORDED, approvedAt: NOW, approvedDigest: "other" },
    });

    expect(() => world.hold("design_first")).toThrow(GateReached);
  });

  test("stops when the run has no design", () => {
    const world = setUp();

    expect(() => world.hold("design_first")).toThrow(GateReached);
  });

  test("lets the run through when the design was approved", () => {
    const world = setUp({
      existing: { ...RECORDED, approvedAt: NOW, approvedDigest: "d1" },
    });

    expect(() => world.hold("design_first")).not.toThrow();
  });

  test("lets a run through when its pattern has no gate after the design", () => {
    const world = setUp({ existing: RECORDED });

    expect(() => world.hold("implementation")).not.toThrow();
  });
});
