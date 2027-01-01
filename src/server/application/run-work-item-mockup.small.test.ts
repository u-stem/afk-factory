import { describe, expect, test } from "bun:test";

import {
  type AgentSession,
  RunFailure,
  RunPaused,
  type SecondarySessionOptions,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeDesignMockups,
  createFakeMockupRevisions,
  createFakeRunDesigns,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import {
  assertDesignToRevise,
  drawMockup,
  failMockupRevision,
  reviseMockup,
} from "@/server/application/run-work-item-mockup";
import type { RunDesign } from "@/server/domain/design";
import {
  type DesignMockup,
  MOCKUP_LIMITS,
} from "@/server/domain/design-mockup";
import type { MockupRevision } from "@/server/domain/mockup-revision";
import type { StageLimit } from "@/server/domain/stage-cap";
import { DESIGN_MOCKUP_FORMAT } from "@/server/infrastructure/design-mockup-format";

const NOW = new Date("2026-12-25T09:00:00.000Z");

const DESIGN: RunDesign = {
  runId: "run-1",
  summary: "Add a search box",
  approach: "Filter the list.",
  files: ["src/list.ts"],
  openQuestions: [],
  details: {
    impact: "None.",
    sections: [{ kind: "screen", text: "A box above the list." }],
  },
  digest: "d1",
  costUsd: 2,
  activeMs: 4000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

const { details: _details, ...WITHOUT_DETAILS } = DESIGN;

const DRAWN = {
  html: "<p>After</p>",
  reason: null,
  assumptions: [],
  openPoints: ["Which?"],
};

const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: undefined,
  durationMs: 0,
  rateLimit: null,
} as const;

type Options = {
  /** 記録した設計。null は、読み戻せないとき。 */
  readonly design?: RunDesign | null;
  /** 見本を頼む起動ごとの答え。省くと、見本1枚。 */
  readonly answers?: readonly unknown[];
  readonly readThrows?: Error;
  readonly budgetLeft?: number;
  readonly timeLeft?: number;
  /** 見本の上限。省くと、既定。 */
  readonly limit?: StageLimit;
  /** 流す段。省くと、最初の見本。 */
  readonly step?: typeof drawMockup;
  /** 記録してある見本。省くと、ない。 */
  readonly mockup?: DesignMockup;
  readonly revisions?: readonly MockupRevision[];
  /** 設計の役割が使った金額(米ドル)。省くと 2.5。 */
  readonly spentUsd?: number;
  /** 設計の役割が使った時間(ミリ秒)。省くと 9000。 */
  readonly spentMs?: number;
  readonly replaceFails?: boolean;
};

// 設計を記録した実行に、見本を頼む。返すのは、記録と、起動の頼みと、開いたセッション。
async function draw(options: Options = {}) {
  const base = fakeContext(NOW);
  const mockups = createFakeDesignMockups(
    options.mockup === undefined ? [] : [options.mockup],
  );
  const mockupRevisions = createFakeMockupRevisions(options.revisions);
  const logged: unknown[][] = [];
  const prompts: string[] = [];
  const labels: (string | undefined)[] = [];
  const opened: (SecondarySessionOptions | undefined)[] = [];
  const designs = createFakeRunDesigns();
  const answers = options.answers ?? [DRAWN];
  let ask = 0;
  const context = {
    ...base,
    stageLimits: {
      ...base.stageLimits,
      ...(options.limit === undefined ? {} : { mockup: options.limit }),
    },
    usage: {
      ...base.usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => options.timeLeft ?? 100 * 60_000,
    },
    secondarySession: (
      _role: string,
      sessionOptions?: SecondarySessionOptions,
    ): AgentSession => {
      opened.push(sessionOptions);
      return {
        work: () => {
          throw new Error("the mockup must not call work");
        },
        keepsCache: () => false,
        answerKeepingCache: () => {
          throw new Error("the cache is not kept");
        },
        read: async (prompt, _purpose, _files, label) => {
          prompts.push(prompt);
          labels.push(label);
          if (options.readThrows !== undefined) throw options.readThrows;
          return COMPLETED;
        },
        answer: async (prompt, _schema, _purpose, label) => {
          prompts.push(prompt);
          labels.push(label);
          const value = answers[ask];
          ask += 1;
          return { ...COMPLETED, structuredOutput: value };
        },
      };
    },
    deps: {
      ...base.deps,
      runDesigns: {
        ...designs,
        findByRun: () =>
          options.design === null ? undefined : (options.design ?? DESIGN),
      },
      designMockups: mockups,
      mockupRevisions,
      replaceFile: async () => {
        if (options.replaceFails === true) throw new Error("no space");
      },
      designMockupFormat: DESIGN_MOCKUP_FORMAT,
      runSessions: createFakeRunSessions([
        {
          runId: "run-1",
          role: "design",
          sessionId: "d",
          settledCostUsd: 0,
          costUsd: options.spentUsd ?? 2.5,
          activeMs: options.spentMs ?? 9000,
        },
      ]),
      logError: (...line: unknown[]) => {
        logged.push(line);
      },
    },
  };
  const thrown = await (options.step ?? drawMockup)(context).then(
    () => undefined,
    (error: unknown) => error,
  );
  return {
    context,
    rows: mockups.rows(),
    finished: mockupRevisions.finished(),
    logged,
    prompts,
    labels,
    opened,
    thrown,
  };
}

describe("drawMockup", () => {
  test("records the mockup with only what it cost beyond the design", async () => {
    expect((await draw()).rows).toEqual([
      {
        runId: "run-1",
        costUsd: 0.5,
        activeMs: 5000,
        createdAt: NOW,
        outcome: "drawn",
        reason: null,
        html: "<p>After</p>",
        assumptions: [],
        openPoints: ["Which?"],
      },
    ]);
  });

  test("names both of its launches after the mockup", async () => {
    expect((await draw()).labels).toEqual(["drawing_mockup", "drawing_mockup"]);
  });

  test("counts its cap from the end of the design", async () => {
    expect((await draw()).opened.map((options) => options?.cap)).toEqual([
      {
        budgetUsd: 2 + MOCKUP_LIMITS.capUsd,
        timeMs: 4000 + MOCKUP_LIMITS.capMs,
      },
    ]);
  });

  // 残りは、既定の上限では始められず、下げた上限なら始められる額である。
  test("starts and limits its session with the cap that was set", async () => {
    const { opened } = await draw({
      limit: { capUsd: 1, capMs: 4 * 60_000 },
      budgetLeft: 1.6,
      timeLeft: 10 * 60_000,
    });

    expect(opened.map((options) => options?.cap)).toEqual([
      { budgetUsd: 2 + 1, timeMs: 4000 + 4 * 60_000 },
    ]);
  });

  test.each<[string, RunDesign]>([
    [
      "without a section of the screens",
      { ...DESIGN, details: { impact: "None.", sections: [] } },
    ],
    ["stored before the sections", WITHOUT_DETAILS],
    [
      "that already has a record of a mockup",
      { ...DESIGN, mockup: { outcome: "failed", reason: "no_mockup" } },
    ],
    [
      "that a person approved",
      { ...DESIGN, approvedAt: NOW, approvedDigest: "d1" },
    ],
  ])("asks for nothing for a design %s", async (_name, design) => {
    const { rows, prompts } = await draw({ design });

    expect([rows, prompts]).toEqual([[], []]);
  });

  test("asks for nothing when the design cannot be read back", async () => {
    const { rows, prompts } = await draw({ design: null });

    expect([rows, prompts]).toEqual([[], []]);
  });

  test("records the reason of a change without a screen", async () => {
    const { rows } = await draw({
      answers: [
        {
          html: null,
          reason: "Only the log.",
          assumptions: [],
          openPoints: [],
        },
      ],
    });

    expect(rows[0]).toMatchObject({
      outcome: "not_needed",
      reason: "Only the log.",
    });
  });

  test("asks once more, telling why, and takes the second answer", async () => {
    const { rows, prompts } = await draw({
      answers: [{ ...DRAWN, html: "a".repeat(MOCKUP_LIMITS.html + 1) }, DRAWN],
    });

    expect([
      rows[0]?.outcome,
      prompts.length,
      prompts.at(-1)?.startsWith("前の答えは、`html` が"),
    ]).toEqual(["drawn", 3, true]);
  });

  test("records a failure after two answers in another shape", async () => {
    const { rows } = await draw({ answers: ["no", "no"] });

    expect(rows[0]).toMatchObject({ outcome: "failed", reason: "no_mockup" });
  });

  test.each<[string, Options, string]>([
    ["too little budget", { budgetLeft: 0.1 }, "budget_short"],
    ["too little time", { timeLeft: 1000 }, "time_short"],
  ])("skips with %s left", async (_name, options, reason) => {
    const { rows, prompts } = await draw(options);

    expect([rows[0]?.outcome, rows[0]?.reason, prompts]).toEqual([
      "skipped",
      reason,
      [],
    ]);
  });

  test.each<[string, Error, string]>([
    [
      "its budget cap",
      new SessionCapReached("design", "budget", "over"),
      "budget_cap",
    ],
    [
      "an error of the agent",
      new RunFailure("agent_error", "x"),
      "agent_error",
    ],
    [
      "a failure of its sandbox",
      new RunFailure("sandbox_failed", "x"),
      "agent_error",
    ],
  ])(
    "records a failure and goes on after %s",
    async (_name, readThrows, reason) => {
      const { rows, thrown } = await draw({ readThrows });

      expect([rows[0]?.outcome, rows[0]?.reason, thrown]).toEqual([
        "failed",
        reason,
        undefined,
      ]);
    },
  );

  test("records nothing when the run is paused, so that it goes on from the mockup", async () => {
    const paused = new RunPaused("user");
    const { rows, thrown } = await draw({ readThrows: paused });

    expect([rows, thrown]).toEqual([[], paused]);
  });
});

const FIRST: DesignMockup = {
  runId: "run-1",
  costUsd: 0.2,
  activeMs: 1000,
  createdAt: NOW,
  outcome: "drawn",
  reason: null,
  html: "<p>After</p>",
  assumptions: [],
  openPoints: [],
};

const revision = (over: Partial<MockupRevision> = {}): MockupRevision => ({
  runId: "run-1",
  number: 1,
  note: "Move the box.",
  entry: null,
  places: [],
  requestedAt: NOW,
  result: null,
  costUsd: 0,
  activeMs: 0,
  finishedAt: null,
  ...over,
});

// 前に終えた直しと、終えていない直し。
const SECOND = [
  revision({
    result: { outcome: "failed", reason: "no_mockup" },
    note: "Left out.",
    costUsd: 0.1,
    activeMs: 500,
    finishedAt: NOW,
  }),
  revision({ number: 2, costUsd: 0.2, activeMs: 3500 }),
];

const revise = (options: Options = {}) =>
  draw({ step: reviseMockup, mockup: FIRST, revisions: SECOND, ...options });

describe("reviseMockup", () => {
  test("records the revised mockup with only what this revision cost", async () => {
    const { finished, rows } = await revise();

    expect([finished, rows]).toEqual([
      [
        {
          runId: "run-1",
          number: 2,
          costUsd: expect.closeTo(0.2),
          activeMs: 3500,
          finishedAt: NOW,
          outcome: "drawn",
          reason: null,
          html: "<p>After</p>",
          assumptions: [],
          openPoints: ["Which?"],
        },
      ],
      [FIRST],
    ]);
  });

  test("counts its cap from the end of what was spent before it", async () => {
    const [opened] = (await revise()).opened;

    expect(opened?.cap).toEqual({
      budgetUsd: expect.closeTo(2.3 + MOCKUP_LIMITS.capUsd),
      timeMs: 5500 + MOCKUP_LIMITS.capMs,
    });
  });

  test("tells the notes that were drawn, and not the ones that were not", async () => {
    const [prompt] = (
      await revise({
        revisions: [
          ...SECOND.slice(0, 1),
          revision({
            number: 2,
            note: "Make it wide.",
            result: { outcome: "drawn", reason: null },
          }),
          revision({ number: 3 }),
        ],
      })
    ).prompts;

    expect([
      prompt?.includes("Make it wide."),
      prompt?.includes("Left out."),
    ]).toEqual([true, false]);
  });

  test("tells the places that the note points to", async () => {
    const place = {
      number: 3,
      label: "Save",
      heading: null,
      tag: "button",
      nth: 1,
      html: "<button>Save</button>",
    };
    const [prompt] = (
      await revise({ revisions: [revision({ places: [place] })] })
    ).prompts;

    expect([
      prompt?.includes("<mockup-places-"),
      prompt?.includes('"label": "Save"'),
    ]).toEqual([true, true]);
  });

  test("goes on with the note alone when its places cannot be read back", async () => {
    const { finished, prompts } = await revise({
      revisions: [revision({ places: null })],
    });

    expect([
      finished[0]?.outcome,
      prompts[0]?.includes("Move the box."),
      prompts[0]?.includes("<mockup-places-"),
    ]).toEqual(["drawn", true, false]);
  });

  // 前の形の設計は、影響の範囲と節の記録を持たない。
  test("goes on with a design that has no record of its sections", async () => {
    const { details: _, ...design } = DESIGN;
    const { finished } = await revise({ design });

    expect(finished[0]?.outcome).toBe("drawn");
  });

  test.each<[string, Options]>([
    ["when no revision is open", { revisions: SECOND.slice(0, 1) }],
    ["when the design cannot be read back", { design: null }],
  ])("does nothing %s", async (_name, options) => {
    const { finished, prompts } = await revise(options);

    expect([finished, prompts]).toEqual([[], []]);
  });

  test("tells the reason of the agent when the note goes against the design", async () => {
    const { finished } = await revise({
      answers: [
        {
          html: null,
          reason: "It stays there.",
          assumptions: [],
          openPoints: [],
        },
      ],
    });

    expect(finished[0]).toMatchObject({
      outcome: "declined",
      reason: "It stays there.",
    });
  });

  test("records a failure after two answers in another shape", async () => {
    const { finished } = await revise({ answers: ["no", "no"] });

    expect(finished[0]).toMatchObject({
      outcome: "failed",
      reason: "no_mockup",
    });
  });

  test.each<[string, Options]>([
    ["cannot be written for the agent", { replaceFails: true }],
    [
      "cannot be read back",
      {
        mockup: {
          runId: "run-1",
          costUsd: 0.2,
          activeMs: 1000,
          createdAt: NOW,
          outcome: "failed",
          reason: "unreadable_record",
        },
      },
    ],
  ])(
    "records a failure, and asks for nothing, when the current mockup %s",
    async (_name, options) => {
      const { finished, prompts } = await revise(options);

      expect([finished[0], prompts]).toEqual([
        expect.objectContaining({
          outcome: "failed",
          reason: "no_current_mockup",
        }),
        [],
      ]);
    },
  );

  test.each<[string, Options, string]>([
    ["budget", { budgetLeft: 0.1 }, "budget_short"],
    ["time", { timeLeft: 1000 }, "time_short"],
  ])("skips with too little %s left", async (_name, options, reason) => {
    const { finished, prompts } = await revise({
      ...options,
      revisions: [revision()],
    });

    expect([finished[0], prompts]).toEqual([
      expect.objectContaining({ costUsd: 0, outcome: "skipped", reason }),
      [],
    ]);
  });

  test.each<[string, Partial<MockupRevision>]>([
    ["money and time", { costUsd: 0.2, activeMs: 3500 }],
    ["money only", { costUsd: 0.2 }],
    ["time only", { activeMs: 3500 }],
  ])(
    "goes on with a revision that has spent %s before, however little is left",
    async (_name, spent) => {
      const { finished } = await revise({
        revisions: [revision(spent)],
        budgetLeft: 0.1,
      });

      expect(finished[0]?.outcome).toBe("drawn");
    },
  );

  test("records a failure after its budget cap", async () => {
    const { finished } = await revise({
      readThrows: new SessionCapReached("design", "budget", "over"),
    });

    expect(finished[0]).toMatchObject({
      outcome: "failed",
      reason: "budget_cap",
      costUsd: expect.closeTo(0.2),
    });
  });

  test("records nothing when the run is paused, so that it goes on from the revision", async () => {
    const paused = new RunPaused("user");
    const { finished, thrown } = await revise({ readThrows: paused });

    expect([finished, thrown]).toEqual([[], paused]);
  });
});

describe("assertDesignToRevise", () => {
  const check = async (options: Options) => {
    const { context } = await revise({ step: async () => {}, ...options });
    return () => assertDesignToRevise(context);
  };

  test("fails the run when a revision is open and the design cannot be read back", async () => {
    expect(await check({ design: null })).toThrow(
      "the design cannot be read back, so there is no mockup to revise",
    );
  });

  test.each<[string, Options]>([
    ["the design is there", {}],
    ["no revision is open", { design: null, revisions: [] }],
  ])("does nothing when %s", async (_name, options) => {
    expect(await check(options)).not.toThrow();
  });
});

describe("failMockupRevision", () => {
  async function fail(options: Options & { readonly worktree?: boolean } = {}) {
    const drawn = await revise({ step: async () => {}, ...options });
    const { deps, run } = drawn.context;
    const returned = await failMockupRevision(
      {
        ...deps,
        git: { ...deps.git, hasWorktree: async () => options.worktree ?? true },
      },
      run,
      new RunFailure("setup_failed", "secret words"),
    );
    return { returned, finished: drawn.finished, logged: drawn.logged };
  }

  test("closes the revision with the kind of the failure and what it spent", async () => {
    expect(await fail()).toEqual({
      returned: true,
      finished: [
        {
          runId: "run-1",
          number: 2,
          costUsd: expect.closeTo(0.2),
          activeMs: 3500,
          finishedAt: NOW,
          outcome: "failed",
          reason: "setup_failed",
        },
      ],
      logged: [
        [
          "The mockup revision of the design of run run-1 did not finish:",
          "reason=setup_failed",
        ],
      ],
    });
  });

  test.each<[string, Parameters<typeof fail>[0]]>([
    ["the design cannot be read back", { design: null }],
    ["the worktree is gone", { worktree: false }],
  ])(
    "closes the revision, but leaves the run to fail, when %s",
    async (_name, options) => {
      expect(await fail(options)).toMatchObject({
        returned: false,
        finished: [
          {
            number: 2,
            costUsd: 0.2,
            activeMs: 3500,
            outcome: "failed",
            reason: "setup_failed",
          },
        ],
      });
    },
  );

  test.each<[string, Parameters<typeof fail>[0]]>([
    ["no revision is open", { revisions: [] }],
    [
      "a person approved the design",
      { design: { ...DESIGN, approvedAt: NOW, approvedDigest: "d1" } },
    ],
  ])("leaves the failure to the run when %s", async (_name, options) => {
    expect(await fail(options)).toEqual({
      returned: false,
      finished: [],
      logged: [],
    });
  });
});
