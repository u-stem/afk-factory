import { describe, expect, test } from "bun:test";

import {
  type AgentSession,
  RunFailure,
  RunPaused,
  type SecondarySessionOptions,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeDesignRefutations,
  createFakeRunDesigns,
  createFakeRunSessions,
  fakeContext,
  NO_GIT,
  START,
} from "@/server/application/run-work-item-context.test-support";
import { refuteDesign } from "@/server/application/run-work-item-refutation";
import type { Design } from "@/server/domain/design";
import {
  DESIGN_REFUTATION_LIMITS,
  type DesignDraftRecord,
  type DesignRefutation,
  type ObjectionDraft,
  type ReceivedObjections,
} from "@/server/domain/design-refutation";
import type { LaunchPurpose } from "@/server/domain/launch-purpose";
import type { Requirements } from "@/server/domain/requirements";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import type { StageLimits } from "@/server/domain/stage-limits";
import { DESIGN_REFUTATION_FORMAT } from "@/server/infrastructure/design-refutation-format";

const NOW = new Date("2026-12-24T09:00:00.000Z");

const DESIGN: Design = {
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
};
const FIXED: Design = { ...DESIGN, summary: "Search titles and tags" };

const REQUIREMENTS: Requirements = {
  summary: "Readers can search the posts",
  acceptanceCriteria: ["The list narrows by title", "The list narrows by tag"],
  constraints: ["Keep the order"],
  outOfScope: [],
  openQuestions: [],
};

const DRAFT: DesignDraftRecord = {
  runId: "run-1",
  draft: DESIGN,
  draftCostUsd: 1.5,
  draftActiveMs: 4000,
  createdAt: NOW,
};

const OBJECTION: ObjectionDraft = {
  label: "must",
  about: "approach",
  title: "The filter drops the tags",
  body: "A tag never matches.",
  evidence: ["src/list.ts:2"],
};
const BASELESS: ObjectionDraft = { ...OBJECTION, evidence: ["src/no.ts:1"] };

const RECEIVED: ReceivedObjections = {
  objections: [
    {
      ...OBJECTION,
      evidence: [{ kind: "code", path: "src/list.ts", line: 2 }],
    },
  ],
  dropped: [],
};

const answersOf = (
  status: "fixed" | "declined",
  design: unknown,
  numbers: readonly number[] = [1],
) => ({
  answers: numbers.map((number) => ({ number, status, reason: "Read again." })),
  design,
});

const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: undefined,
  durationMs: 0,
  rateLimit: null,
} as const;

type Planned = { readonly value: unknown } | { readonly throws: Error };

type Options = {
  /** 反論を頼む起動ごとの答え。省くと、証拠のある MUST の反論1件。 */
  readonly reports?: readonly Planned[];
  /** 答えを頼む起動ごとの答え。省くと、直した設計。 */
  readonly answers?: readonly Planned[];
  /** 読む起動が投げる例外。 */
  readonly readThrows?: Partial<Record<SecondarySessionRole, Error>>;
  readonly record?: Exclude<DesignRefutation, { readonly state: "finished" }>;
  readonly requirements?: Requirements;
  readonly budgetLeft?: number;
  readonly timeLeft?: number;
  /** 反証と答えの上限。省くと、既定。 */
  readonly limits?: Partial<StageLimits>;
  /** 読む起動が知らせる、作業のフォルダの外を読んだ数。 */
  readonly outside?: number;
};

function setUp(options: Options = {}) {
  const designs = createFakeRunDesigns();
  const record = options.record ?? { state: "drafted", ...DRAFT };
  const refutations = createFakeDesignRefutations(designs, [record]);
  const calls: {
    role: SecondarySessionRole;
    kind: "read" | "answer";
    prompt: string;
    purpose: LaunchPurpose;
    files?: readonly string[] | undefined;
  }[] = [];
  const opened: {
    role: SecondarySessionRole;
    options: SecondarySessionOptions | undefined;
  }[] = [];
  const read: { sha: string; path: string }[] = [];
  const logged: string[] = [];
  const planned: Partial<Record<SecondarySessionRole, readonly Planned[]>> = {
    design_refutation: options.reports ?? [
      { value: { objections: [OBJECTION] } },
    ],
    design: options.answers ?? [{ value: answersOf("fixed", FIXED) }],
  };
  const base = fakeContext(NOW);
  const context = {
    ...base,
    stageLimits: { ...base.stageLimits, ...options.limits },
    usage: {
      ...base.usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => options.timeLeft ?? 100 * 60_000,
    },
    secondarySession: (
      role: SecondarySessionRole,
      sessionOptions?: SecondarySessionOptions,
    ): AgentSession => {
      opened.push({ role, options: sessionOptions });
      let ask = 0;
      return {
        work: () => {
          throw new Error("the refutation must not call work");
        },
        keepsCache: () => false,
        answerKeepingCache: () => {
          throw new Error("the cache is not kept");
        },
        read: async (prompt, purpose, files) => {
          calls.push({ role, kind: "read", prompt, purpose, files });
          sessionOptions?.onReadAudit?.(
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
          const thrown = options.readThrows?.[role];
          if (thrown !== undefined) throw thrown;
          return COMPLETED;
        },
        answer: async (prompt, _schema, purpose) => {
          calls.push({ role, kind: "answer", prompt, purpose });
          const plans = planned[role] ?? [];
          const plan = plans[Math.min(ask, plans.length - 1)];
          ask += 1;
          if (plan === undefined) throw new Error("no answer is planned");
          if ("throws" in plan) throw plan.throws;
          return { ...COMPLETED, structuredOutput: plan.value };
        },
      };
    },
    deps: {
      ...base.deps,
      runDesigns: designs,
      designRefutations: refutations,
      designRefutationFormat: DESIGN_REFUTATION_FORMAT,
      runSessions: createFakeRunSessions([
        {
          runId: "run-1",
          role: "design",
          sessionId: "d",
          settledCostUsd: 0,
          costUsd: 1.8,
          activeMs: 5000,
        },
        {
          runId: "run-1",
          role: "design_refutation",
          sessionId: "r",
          settledCostUsd: 0,
          costUsd: 0.9,
          activeMs: 2000,
        },
      ]),
      git: {
        ...NO_GIT,
        readFile: async (_repository: string, sha: string, path: string) => {
          read.push({ sha, path });
          if (path.startsWith("-")) throw new Error("bad path");
          return path === "src/list.ts" ? "one\ntwo\n" : undefined;
        },
      },
      logError: (message: string, detail: unknown) => {
        logged.push(`${message} ${String(detail)}`);
      },
    },
  };
  return {
    run: () =>
      refuteDesign(context, {
        record,
        requirements:
          options.requirements === undefined
            ? undefined
            : { ...options.requirements, approved: true },
        notes: [],
        readDesign: (value) =>
          Bun.deepEquals(value, DESIGN) || Bun.deepEquals(value, FIXED)
            ? {
                content: Bun.deepEquals(value, FIXED) ? FIXED : DESIGN,
                exceeded: [],
              }
            : { content: undefined, exceeded: [{ field: "files", limit: 30 }] },
      }),
    refutation: () => refutations.rows().get("run-1"),
    design: () => designs.rows().get("run-1"),
    calls,
    opened,
    read,
    logged,
  };
}

describe("refuteDesign", () => {
  test("asks a new session to refute, and the session of the design to answer", async () => {
    const world = setUp();

    await world.run();

    expect(
      world.calls.map(({ role, kind, purpose }) => [role, kind, purpose]),
    ).toEqual([
      ["design_refutation", "read", "review"],
      ["design_refutation", "answer", "review"],
      ["design", "read", "plan"],
      ["design", "answer", "plan"],
    ]);
  });

  test("limits the refuter alone, and the answer on top of what the draft used", async () => {
    const world = setUp();

    await world.run();

    const { capUsd, capMs, answerUsd, answerMs } = DESIGN_REFUTATION_LIMITS;
    expect(
      world.opened.map(({ role, options }) => [
        role,
        options?.cap,
        options?.fresh,
      ]),
    ).toEqual([
      ["design_refutation", { budgetUsd: capUsd, timeMs: capMs }, true],
      [
        "design",
        { budgetUsd: 1.5 + answerUsd, timeMs: 4000 + answerMs },
        undefined,
      ],
    ]);
  });

  // 残りは、既定の上限では始められず、下げた上限なら始められる額である。
  test("starts and limits both sessions with the caps that were set", async () => {
    const world = setUp({
      limits: {
        refutation: { capUsd: 1, capMs: 4 * 60_000 },
        refutationAnswer: { capUsd: 0.5, capMs: 2 * 60_000 },
      },
      budgetLeft: 2.2,
      timeLeft: 12 * 60_000,
    });

    await world.run();

    expect(world.opened.map(({ options }) => options?.cap)).toEqual([
      { budgetUsd: 1, timeMs: 4 * 60_000 },
      { budgetUsd: 1.5 + 0.5, timeMs: 4000 + 2 * 60_000 },
    ]);
  });

  test("keeps the part of the answer and the reserve when the cap of the refuter was raised", async () => {
    const world = setUp({
      limits: { refutation: { capUsd: 50, capMs: 60 * 60_000 } },
      budgetLeft: 4,
      timeLeft: 22 * 60_000,
    });

    await world.run();

    // 使った分(0.9米ドルと2秒)に、残りから、答えの分(1米ドルと5分)と予備(0.5米ドルと5分)を引いた分を足す。
    expect(world.opened[0]?.options?.cap).toEqual({
      budgetUsd: expect.closeTo(0.9 + 2.5),
      timeMs: 2000 + 12 * 60_000,
      runBound: ["budget", "time"],
    });
  });

  test("records the fixed design as the design of the run, with the cost of its session", async () => {
    const world = setUp();

    await world.run();

    expect(world.design()).toMatchObject({
      ...FIXED,
      costUsd: 1.8,
      activeMs: 5000,
    });
  });

  test("records the objections with their answers, and the cost of the refuter", async () => {
    const world = setUp();

    await world.run();

    expect(world.refutation()).toEqual({
      state: "finished",
      runId: "run-1",
      createdAt: NOW,
      costUsd: 0.9,
      activeMs: 2000,
      outcome: "refuted",
      reason: null,
      objections: RECEIVED.objections.map((objection) => ({
        ...objection,
        answer: { status: "fixed", reason: "Read again." },
      })),
      dropped: [],
      answerStop: null,
    });
  });

  test("checks the evidence at the commit where the run starts", async () => {
    const world = setUp();

    await world.run();

    expect(world.read).toEqual([{ sha: START, path: "src/list.ts" }]);
  });

  test("checks a number against the requirements", async () => {
    const world = setUp({
      requirements: REQUIREMENTS,
      reports: [
        {
          value: {
            objections: [{ ...OBJECTION, evidence: ["受け入れ条件 2"] }],
          },
        },
      ],
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      objections: [{ evidence: [{ kind: "criterion", number: 2 }] }],
    });
  });

  test("keeps the draft, and asks for no answer, when there is no objection", async () => {
    const world = setUp({ reports: [{ value: { objections: [] } }] });

    await world.run();

    expect([
      world.calls.length,
      world.design()?.summary,
      world.refutation(),
    ]).toEqual([
      2,
      DESIGN.summary,
      expect.objectContaining({ outcome: "refuted", objections: [] }),
    ]);
  });

  test("keeps the draft when every objection is declined, even when a design came back", async () => {
    const world = setUp({
      answers: [{ value: answersOf("declined", FIXED) }],
    });

    await world.run();

    expect([world.design()?.summary, world.refutation()]).toEqual([
      DESIGN.summary,
      expect.objectContaining({
        objections: [
          expect.objectContaining({
            answer: { status: "declined", reason: "Read again." },
          }),
        ],
      }),
    ]);
  });
});

describe("a refutation that is not possible", () => {
  test.each([
    ["budget", { budgetLeft: 3 }, "budget_short"],
    ["time", { timeLeft: 60_000 }, "time_short"],
  ] as const)(
    "is skipped when the run has too little %s left",
    async (_name, options, reason) => {
      const world = setUp(options);

      await world.run();

      expect([
        world.calls.length,
        world.refutation(),
        world.design()?.summary,
      ]).toEqual([
        0,
        expect.objectContaining({ outcome: "skipped", reason }),
        DESIGN.summary,
      ]);
    },
  );

  test.each([
    [
      "budget_cap",
      new SessionCapReached("design_refutation", "budget", "over"),
    ],
    ["time_cap", new SessionCapReached("design_refutation", "time", "over")],
    ["run_budget", new RunFailure("budget_exceeded", "over")],
    ["run_time", new RunFailure("time_exceeded", "over")],
    ["agent_error", new RunFailure("agent_error", "broken")],
    ["agent_error", new RunFailure("sandbox_failed", "no daemon")],
  ] as const)(
    "is recorded as a failure (%s), and the draft goes on",
    async (reason, thrown) => {
      const world = setUp({ readThrows: { design_refutation: thrown } });

      await world.run();

      expect([world.refutation(), world.design()?.summary]).toEqual([
        expect.objectContaining({ outcome: "failed", reason }),
        DESIGN.summary,
      ]);
    },
  );

  test("logs only the word of the reason", async () => {
    const world = setUp({
      readThrows: { design_refutation: new RunFailure("agent_error", "text") },
    });

    await world.run();

    expect(world.logged).toEqual([
      "The refutation of the design of run run-1 did not finish: reason=agent_error",
    ]);
  });

  test.each([
    ["a pause", new RunPaused("user")],
    ["a changed extension", new RunFailure("extension_mismatch", "changed")],
  ])("goes through unrecorded for %s", async (_name, thrown) => {
    const world = setUp({ readThrows: { design_refutation: thrown } });

    await expect(world.run()).rejects.toBe(thrown);
    expect(world.refutation()?.state).toBe("drafted");
  });

  test("fails when two reports are in another shape", async () => {
    const world = setUp({ reports: [{ value: "words" }] });

    await world.run();

    expect([world.calls.length, world.refutation()]).toEqual([
      3,
      expect.objectContaining({ outcome: "failed", reason: "no_report" }),
    ]);
  });
});

describe("an objection without evidence", () => {
  test("is dropped at once when only the second report has the right shape", async () => {
    const world = setUp({
      reports: [
        { value: "words" },
        { value: { objections: [OBJECTION, { ...BASELESS, title: "Other" }] } },
      ],
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      objections: [{ title: OBJECTION.title }],
      dropped: [{ title: "Other" }],
    });
  });

  test("is asked for again with the reason, and taken when the evidence is there", async () => {
    const world = setUp({
      reports: [
        { value: { objections: [BASELESS] } },
        { value: { objections: [OBJECTION] } },
      ],
    });

    await world.run();

    expect([world.calls[2]?.prompt, world.refutation()]).toEqual([
      expect.stringContaining("1件目は、証拠の場所か番号が、ありませんでした"),
      expect.objectContaining({ dropped: [] }),
    ]);
  });

  test("is dropped with its title when the second report has no evidence either", async () => {
    const world = setUp({ reports: [{ value: { objections: [BASELESS] } }] });

    await world.run();

    expect(world.refutation()).toMatchObject({
      outcome: "refuted",
      objections: [],
      dropped: [
        {
          label: "must",
          title: BASELESS.title,
          reason: "evidence_not_found",
        },
      ],
    });
  });

  test("keeps the first report when the second is in another shape", async () => {
    const world = setUp({
      reports: [
        {
          value: { objections: [OBJECTION, { ...BASELESS, title: "Other" }] },
        },
        { value: "words" },
      ],
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      objections: [{ title: OBJECTION.title }],
      dropped: [{ title: "Other" }],
    });
  });

  test("does not take the accepted objection away when the second report leaves it out", async () => {
    const world = setUp({
      reports: [
        {
          value: { objections: [OBJECTION, { ...BASELESS, title: "Other" }] },
        },
        { value: { objections: [] } },
      ],
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      objections: [{ title: OBJECTION.title }],
      dropped: [{ label: "must", title: "Other" }],
    });
  });

  test("goes on with the first report when the second reaches a limit", async () => {
    const world = setUp({
      reports: [
        {
          value: { objections: [OBJECTION, { ...BASELESS, title: "Other" }] },
        },
        {
          throws: new SessionCapReached("design_refutation", "budget", "over"),
        },
      ],
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      outcome: "refuted",
      objections: [{ title: OBJECTION.title }],
      dropped: [{ title: "Other" }],
    });
  });

  test("stops without a record when a pause stops the second report", async () => {
    const paused = new RunPaused("user");
    const world = setUp({
      reports: [{ value: { objections: [BASELESS] } }, { throws: paused }],
    });

    await expect(world.run()).rejects.toBe(paused);
    expect(world.refutation()?.state).toBe("drafted");
  });

  test("counts a path that git refuses as not there", async () => {
    const world = setUp({
      reports: [
        { value: { objections: [{ ...OBJECTION, evidence: ["--output:1"] }] } },
      ],
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      dropped: [{ reason: "evidence_not_found" }],
    });
  });
});

describe("an answer that cannot be taken", () => {
  test.each([
    ["is in another shape", "words", "決まった形ではありませんでした"],
    [
      "leaves an objection out",
      answersOf("fixed", FIXED, []),
      "1つずつ対応していませんでした",
    ],
    [
      "answers a number that is not there",
      answersOf("fixed", FIXED, [2]),
      "1つずつ対応していませんでした",
    ],
    [
      "gives no reason",
      { answers: [{ number: 1, status: "fixed", reason: " " }], design: FIXED },
      "1つずつ対応していませんでした",
    ],
    [
      "says fixed without a design",
      answersOf("fixed", null),
      "設計が変わっていませんでした",
    ],
    [
      "says fixed with the same design",
      answersOf("fixed", DESIGN),
      "設計が変わっていませんでした",
    ],
    [
      "breaks a rule of the design",
      answersOf("fixed", { files: "many" }),
      "30",
    ],
  ])("is asked for again when it %s", async (_name, first, told) => {
    const world = setUp({
      answers: [{ value: first }, { value: answersOf("fixed", FIXED) }],
    });

    await world.run();

    expect([world.calls.at(-1)?.prompt, world.design()?.summary]).toEqual([
      expect.stringContaining(told),
      FIXED.summary,
    ]);
  });

  test("leaves the objections unanswered and the draft in place after the second", async () => {
    const world = setUp({ answers: [{ value: "words" }] });

    await world.run();

    expect([world.refutation(), world.design()?.summary]).toEqual([
      expect.objectContaining({
        outcome: "refuted",
        answerStop: "no_answer",
        objections: [expect.objectContaining({ answer: null })],
      }),
      DESIGN.summary,
    ]);
  });

  test("leaves the objections unanswered when the answer reaches its limit", async () => {
    const world = setUp({
      readThrows: { design: new SessionCapReached("design", "time", "over") },
    });

    await world.run();

    expect(world.refutation()).toMatchObject({
      outcome: "refuted",
      answerStop: "time_cap",
    });
  });

  test("keeps the objections when a pause stops the answer", async () => {
    const paused = new RunPaused("user");
    const world = setUp({ readThrows: { design: paused } });

    await expect(world.run()).rejects.toBe(paused);
    expect(world.refutation()).toEqual({
      state: "objected",
      ...DRAFT,
      ...RECEIVED,
    });
  });
});

describe("a run that resumes with objections", () => {
  test("asks only for the answers, even with little budget left", async () => {
    const world = setUp({
      record: { state: "objected", ...DRAFT, ...RECEIVED },
      budgetLeft: 1,
    });

    await world.run();

    expect([
      world.calls.map(({ role }) => role),
      world.design()?.summary,
    ]).toEqual([["design", "design"], FIXED.summary]);
  });
});

describe("the reads outside the worktree", () => {
  test("are logged as a count for the refuter and for the answer", async () => {
    const world = setUp({ outside: 2 });

    await world.run();

    expect(world.logged).toEqual([
      "The refutation of the design of run run-1 read outside the worktree: 2",
      "The answer to the refutation of run run-1 read outside the worktree: 2",
    ]);
  });

  test("are not logged when there are none", async () => {
    const world = setUp({ outside: 0 });

    await world.run();

    expect(world.logged).toEqual([]);
  });
});
