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
  createFakeRunDesigns,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { drawMockup } from "@/server/application/run-work-item-mockup";
import type { RunDesign } from "@/server/domain/design";
import { MOCKUP_LIMITS } from "@/server/domain/design-mockup";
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
};

const { details: _details, ...WITHOUT_DETAILS } = DESIGN;

const DRAWN = { html: "<p>After</p>", reason: null, openPoints: ["Which?"] };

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
};

// 設計を記録した実行に、見本を頼む。返すのは、記録と、起動の頼みと、開いたセッション。
async function draw(options: Options = {}) {
  const base = fakeContext(NOW);
  const mockups = createFakeDesignMockups();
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
      designMockupFormat: DESIGN_MOCKUP_FORMAT,
      runSessions: createFakeRunSessions([
        {
          runId: "run-1",
          role: "design",
          sessionId: "d",
          settledCostUsd: 0,
          costUsd: 2.5,
          activeMs: 9000,
        },
      ]),
      logError: () => {},
    },
  };
  const thrown = await drawMockup(context).then(
    () => undefined,
    (error: unknown) => error,
  );
  return { rows: mockups.rows(), prompts, labels, opened, thrown };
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
      answers: [{ html: null, reason: "Only the log.", openPoints: [] }],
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
