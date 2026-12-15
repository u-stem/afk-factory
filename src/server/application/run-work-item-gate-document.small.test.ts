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
  createFakeRunRequirements,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import {
  assertDocumentAffordable,
  continuesInput,
  holdForReview,
  writeDocumentBeforeImplementing,
} from "@/server/application/run-work-item-gate-document";
import { DESIGN_LIMITS } from "@/server/domain/design";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  type GateDocument,
} from "@/server/domain/gate-document";
import { REQUIREMENTS_LIMITS } from "@/server/domain/requirements";
import type { FailureKind, RunPhase } from "@/server/domain/run";
import type { SecondarySessionRole } from "@/server/domain/run-session";

const NOW = new Date("2026-12-14T09:00:00.000Z");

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

// 文書ごとの、見本と期待。手順は同じで、違いは、記録先と、役割と、段階と、失敗の種類と、上限と、頼む文である。
const CASES = {
  requirements: {
    pattern: "requirements_first",
    role: "requirements",
    limits: REQUIREMENTS_LIMITS,
    summary: "Search the posts by title",
    noun: "requirements",
    exceededText: "受け入れ条件の 2 件目が 300 文字を超えていました。",
    failureKind: "no_requirements",
    content: {
      summary: "Search the posts by title",
      acceptanceCriteria: ["The list narrows to matching titles"],
      outOfScope: [],
      openQuestions: [],
    },
    prompt: "この変更が満たすべきことを、要件として書いてください",
  },
  design: {
    pattern: "design_first",
    role: "design",
    limits: DESIGN_LIMITS,
    summary: "Add a search box",
    noun: "design",
    exceededText:
      "変える見込みのファイルの 2 件目が 200 文字を超えていました。",
    failureKind: "no_design",
    content: {
      summary: "Add a search box",
      approach: "Filter the posts by title.",
      files: ["src/list.ts"],
      openQuestions: [],
    },
    prompt: "何をどう変えるかを設計してください",
  },
} as const satisfies Record<
  GateDocument,
  {
    readonly pattern: FlowPattern;
    readonly role: SecondarySessionRole;
    readonly limits: typeof DESIGN_LIMITS;
    readonly summary: string;
    readonly noun: string;
    readonly exceededText: string;
    readonly failureKind: FailureKind;
    readonly content: unknown;
    readonly prompt: string;
  }
>;

// 記録済みの文書。承認の欄は、呼ぶ側が決める。
type Existing = {
  readonly approvedAt: Date | null;
  readonly approvedDigest: string | null;
  readonly digest: string;
};

type Options = {
  /** 実行の金額の残り(米ドル)。省くと、十分。 */
  readonly budgetLeft?: number;
  readonly timeLeft?: number;
  readonly existing?: Existing;
  readonly roleRow?: RunSession;
  /** 文書を頼む起動ごとの答え。省くと、形に沿った文書を返す。 */
  readonly answers?: readonly (
    { readonly structured: unknown } | { readonly throws: Error }
  )[];
  readonly readThrows?: Error;
  /** 文書を頼む起動が、役割の行に足す金額と時間。 */
  readonly spend?: { readonly costUsd: number; readonly activeMs: number };
  /** 読む起動が知らせる、作業のフォルダの外を読んだ数。省くと、確かめが得られなかった起動になる。 */
  readonly outside?: number;
};

function setUp(document: GateDocument, options: Options = {}) {
  const found = CASES[document];
  const designs = createFakeRunDesigns(
    document === "design" && options.existing !== undefined
      ? [
          {
            ...CASES.design.content,
            runId: "run-1",
            costUsd: 0,
            activeMs: 0,
            createdAt: NOW,
            ...options.existing,
          },
        ]
      : [],
  );
  const requirements = createFakeRunRequirements(
    document === "requirements" && options.existing !== undefined
      ? [
          {
            ...CASES.requirements.content,
            runId: "run-1",
            costUsd: 0,
            activeMs: 0,
            createdAt: NOW,
            ...options.existing,
          },
        ]
      : [],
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
      throw new Error("the document must not call work");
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
          role: found.role,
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
  const shaped = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "ok" in value &&
    value.ok === true;
  const overLimit = (value: unknown) =>
    value !== null &&
    typeof value === "object" &&
    "over" in value &&
    value.over === true;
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
      runRequirements: requirements,
      runDesigns: designs,
      requirementsFormat: {
        jsonSchema: '{"type":"object"}',
        parse: (value) =>
          shaped(value)
            ? { kind: "read", requirements: CASES.requirements.content }
            : overLimit(value)
              ? {
                  kind: "over_limit",
                  exceeded: [
                    {
                      field: "acceptanceCriterion",
                      limit: 300,
                      position: 2,
                    },
                  ],
                }
              : { kind: "invalid" },
      },
      designFormat: {
        jsonSchema: '{"type":"object"}',
        parse: (value) =>
          shaped(value)
            ? { kind: "read", design: CASES.design.content }
            : overLimit(value)
              ? {
                  kind: "over_limit",
                  exceeded: [{ field: "file", limit: 200, position: 2 }],
                }
              : { kind: "invalid" },
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  };
  return {
    run: () => writeDocumentBeforeImplementing(context, document),
    hold: (pattern: FlowPattern) => holdForReview(context, pattern, document),
    rows: () => (document === "design" ? designs.rows() : requirements.rows()),
    sessions,
    calls,
    opened,
    prompts,
    schemas,
    phases,
    logged,
  };
}

describe.each(GATE_DOCUMENT_NAMES)(
  "writeDocumentBeforeImplementing for the %s",
  (document) => {
    const found = CASES[document];
    const noun = found.noun;
    const limits = found.limits;
    const run = (options: Options = {}) => setUp(document, options);

    test("records the document that the agent wrote", async () => {
      const world = run({ spend: { costUsd: 0.4, activeMs: 3000 } });

      await world.run();

      expect(world.rows().get("run-1")).toEqual({
        ...found.content,
        runId: "run-1",
        digest: `digest of ${found.summary}`,
        approvedAt: null,
        approvedDigest: null,
        costUsd: 0.4,
        activeMs: 3000,
        createdAt: NOW,
      });
    });

    test("puts the run in the phase of the document", async () => {
      const world = run();

      await world.run();

      expect(world.phases).toEqual([GATE_DOCUMENTS[document].phase]);
    });

    test("reads first, and then asks for the document in the shape", async () => {
      const world = run();

      await world.run();

      expect(world.calls).toEqual(["read", "answer"]);
    });

    test("gives the agent the schema of the document", async () => {
      const world = run();

      await world.run();

      expect(world.schemas).toEqual(['{"type":"object"}']);
    });

    test("opens a fresh session of the role of the document", async () => {
      const world = run();

      await world.run();

      expect(world.opened.map((one) => [one.role, one.options?.fresh])).toEqual(
        [[found.role, true]],
      );
    });

    test("hands the item to the agent in the prompt of the document", async () => {
      const world = run();

      await world.run();

      expect(world.prompts[0]).toContain("Add search");
    });

    test("asks for the document of its own kind", async () => {
      const world = run();

      await world.run();

      expect(world.prompts[0]).toContain(found.prompt);
    });

    test("caps the document by the limits of the document", async () => {
      const world = run();

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: limits.capUsd,
        timeMs: limits.capMs,
      });
    });

    test("narrows the cap to what the run keeps beyond the reserve", async () => {
      const world = run({ budgetLeft: limits.reserveUsd + 1 });

      await world.run();

      expect(world.opened[0]?.options?.cap?.budgetUsd).toBe(1);
    });

    test("counts what an earlier start of the document spent against the cap", async () => {
      const world = run({
        roleRow: {
          runId: "run-1",
          role: found.role,
          sessionId: "old",
          costUsd: 1.5,
          settledCostUsd: 0,
          activeMs: 60_000,
        },
      });

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: limits.capUsd,
        timeMs: limits.capMs,
      });
    });

    test("does nothing when the run already has the document", async () => {
      const world = run({
        existing: { digest: "d", approvedAt: null, approvedDigest: null },
      });

      await world.run();

      expect([world.opened, world.phases]).toEqual([[], []]);
    });

    test("asks once more when the first answer is not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.calls).toEqual(["read", "answer", "answer"]);
    });

    test("says in the second request that the first answer was not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.prompts.at(-1)).toContain("決まった形ではありませんでした");
    });

    test("records the document of the second answer", async () => {
      const world = run({
        answers: [{ structured: { nope: true } }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.rows().get("run-1")?.summary).toBe(found.summary);
    });

    test("fails with the failure of the document when two answers are not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
      });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure).toEqual(
        new RunFailure(
          GATE_DOCUMENTS[document].failureKind,
          `the agent wrote no valid ${noun}`,
        ),
      );
    });

    test("records nothing when two answers are not in the shape", async () => {
      const world = run({
        answers: [{ structured: { nope: 1 } }, { structured: { nope: 2 } }],
      });
      await world.run().catch(() => undefined);

      expect(world.rows().size).toBe(0);
    });

    test("lets the failure of the agent through as it is", async () => {
      const failure = new RunFailure("agent_error", "the agent failed");
      const world = run({ readThrows: failure });

      expect(await world.run().catch((error: unknown) => error)).toBe(failure);
    });

    test("lets the cap of the document through", async () => {
      const cap = new SessionCapReached(found.role, "budget", "cap");
      const world = run({ answers: [{ throws: cap }] });

      expect(await world.run().catch((error: unknown) => error)).toBe(cap);
    });

    test("lets a stop through", async () => {
      const stopped = new RunStopped();
      const world = run({ answers: [{ throws: stopped }] });

      expect(await world.run().catch((error: unknown) => error)).toBe(stopped);
    });

    test("lets the usage limit through", async () => {
      const limit = new UsageLimitReached(null);
      const world = run({ readThrows: limit });

      expect(await world.run().catch((error: unknown) => error)).toBe(limit);
    });

    test("fails with budget_exceeded when the run keeps no more than the reserve of money", async () => {
      const world = run({ budgetLeft: limits.reserveUsd });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure instanceof RunFailure && failure.kind).toBe(
        "budget_exceeded",
      );
    });

    test("fails with time_exceeded when the run keeps no more than the reserve of time", async () => {
      const world = run({ timeLeft: limits.reserveMs });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure instanceof RunFailure && failure.kind).toBe(
        "time_exceeded",
      );
    });

    test("does not start the agent when the run keeps too little", async () => {
      const world = run({ budgetLeft: limits.reserveUsd });
      await world.run().catch(() => undefined);

      expect(world.opened).toEqual([]);
    });

    test("logs the count of reads outside the worktree, and not where they were", async () => {
      const world = run({ outside: 2 });

      await world.run();

      expect(world.logged).toEqual([
        `The ${noun} of run run-1 read outside the worktree: 2`,
      ]);
    });

    test("logs nothing when no read was outside the worktree", async () => {
      const world = run({ outside: 0 });

      await world.run();

      expect(world.logged).toEqual([]);
    });
  },
);

describe.each(GATE_DOCUMENT_NAMES)(
  "writeDocumentBeforeImplementing for the %s over a limit",
  (document) => {
    const found = CASES[document];
    const OVER = { structured: { over: true } };
    const run = (options: Options = {}) => setUp(document, options);

    test("does not record a document that exceeds a limit, though it is in the shape", async () => {
      const world = run({ answers: [OVER, OVER] });
      await world.run().catch(() => undefined);

      expect(world.rows().size).toBe(0);
    });

    test("says in the second request which limit the first answer exceeded", async () => {
      const world = run({ answers: [OVER, { structured: { ok: true } }] });

      await world.run();

      expect(world.prompts.at(-1)).toContain(
        `前の答えは、上限を超えていたので、受け取りませんでした。${found.exceededText}`,
      );
    });

    test("records the document of the second answer when it fits", async () => {
      const world = run({ answers: [OVER, { structured: { ok: true } }] });

      await world.run();

      expect(world.rows().get("run-1")?.summary).toBe(found.summary);
    });

    test("fails when both answers exceed a limit", async () => {
      const world = run({ answers: [OVER, OVER] });

      const failure = await world.run().catch((error: unknown) => error);

      expect(failure).toEqual(
        new RunFailure(
          found.failureKind,
          `the agent wrote no valid ${found.noun}`,
        ),
      );
    });
  },
);

describe.each(GATE_DOCUMENT_NAMES)("holdForReview for the %s", (document) => {
  const found = CASES[document];
  const RECORDED: Existing = {
    digest: "d1",
    approvedAt: null,
    approvedDigest: null,
  };

  test("stops with the reason of the gate when nobody approved the document", () => {
    const world = setUp(document, { existing: RECORDED });

    expect(() => world.hold(found.pattern)).toThrow(new GateReached(document));
  });

  test("stops with the pause reason of the document", () => {
    const world = setUp(document, { existing: RECORDED });

    expect(() => world.hold(found.pattern)).toThrow(
      `the run was paused at the gate: ${GATE_DOCUMENTS[document].reviewReason}`,
    );
  });

  test("stops when the approval was for another text of the document", () => {
    const world = setUp(document, {
      existing: { ...RECORDED, approvedAt: NOW, approvedDigest: "other" },
    });

    expect(() => world.hold(found.pattern)).toThrow(GateReached);
  });

  test("stops when the run has no document", () => {
    const world = setUp(document);

    expect(() => world.hold(found.pattern)).toThrow(GateReached);
  });

  test("lets the run through when the document was approved", () => {
    const world = setUp(document, {
      existing: { ...RECORDED, approvedAt: NOW, approvedDigest: "d1" },
    });

    expect(() => world.hold(found.pattern)).not.toThrow();
  });

  test("lets a run through when its pattern has no gate after the document", () => {
    const world = setUp(document, { existing: RECORDED });

    expect(() => world.hold("implementation")).not.toThrow();
  });
});

describe.each(GATE_DOCUMENT_NAMES)(
  "assertDocumentAffordable for the %s",
  (document) => {
    const limits = CASES[document].limits;
    const flow = (budgetUsd: number, timeLimitMinutes: number) => {
      const phases: RunPhase[] = [];
      const base = fakeContext(NOW);
      return {
        phases,
        flow: {
          deps: {
            ...base.deps,
            runs: {
              ...base.deps.runs,
              update: (_id: string, changes: { phase?: RunPhase }) => {
                if (changes.phase !== undefined) phases.push(changes.phase);
                return true as const;
              },
            },
          },
          run: base.run,
          settings: {
            ...DEFAULT_FACTORY_SETTINGS,
            budgetUsd,
            timeLimitMinutes,
          },
        },
      };
    };

    test("lets a run through whose limits cover the reserve", () => {
      const { flow: ready } = flow(limits.reserveUsd + 1, 60);

      expect(() => assertDocumentAffordable(ready, document)).not.toThrow();
    });

    test("fails with budget_exceeded when the money is short", () => {
      const { flow: short } = flow(limits.reserveUsd, 60);

      expect(() => assertDocumentAffordable(short, document)).toThrow(
        "the run has too little budget left",
      );
    });

    test("puts the run in the phase of the document before it fails", () => {
      const { flow: short, phases } = flow(limits.reserveUsd, 60);
      try {
        assertDocumentAffordable(short, document);
      } catch {
        // 失敗は、上の試験が確かめる。
      }

      expect(phases).toEqual([GATE_DOCUMENTS[document].phase]);
    });

    test("fails with time_exceeded when the time is short", () => {
      const { flow: short } = flow(100, limits.reserveMs / 60_000);

      expect(() => assertDocumentAffordable(short, document)).toThrow(
        RunFailure,
      );
    });
  },
);

describe("continuesInput", () => {
  const continuation = {
    originRunId: null,
    continuesRunId: "run-0",
  };
  const contextWith = (
    redos: Partial<ReturnType<typeof fakeContext>["deps"]>,
  ): RunContext => {
    const base = fakeContext(NOW);
    return {
      ...base,
      run: { ...base.run, ...continuation },
      deps: { ...base.deps, ...redos },
    };
  };
  const REDO = {
    runId: "run-1",
    previousRunId: "run-0",
    note: "n",
    createdAt: NOW,
  };
  const redos = (found: boolean) => ({
    findByRun: () => (found ? REDO : undefined),
    listInFlow: () => [],
    countInFlow: () => 0,
  });

  test("is true for a continuation run that no redo added", () => {
    expect(continuesInput(contextWith({}))).toBe(true);
  });

  test("is false for a continuation run that a redo of the requirements added", () => {
    expect(
      continuesInput(contextWith({ requirementsRedos: redos(true) })),
    ).toBe(false);
  });

  test("is false for a continuation run that a redo of the design added", () => {
    expect(continuesInput(contextWith({ designRedos: redos(true) }))).toBe(
      false,
    );
  });
});
