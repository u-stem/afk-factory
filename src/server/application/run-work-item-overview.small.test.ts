import { describe, expect, test } from "bun:test";

import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  RunFailure,
  type SecondarySessionOptions,
  SessionCapReached,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeOverviews,
  createFakeRunDesigns,
  createFakeRunSessions,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import { drawOverview } from "@/server/application/run-work-item-overview";
import type { RunDesign } from "@/server/domain/design";
import { OVERVIEW_LIMITS } from "@/server/domain/design-overview";
import { PLAIN_OVERVIEW } from "@/server/domain/design-overview.test-support";
import type { RunRequirements } from "@/server/domain/requirements";

const NOW = new Date("2026-12-31T00:00:00.000Z");

const DESIGN: RunDesign = {
  runId: "run-1",
  summary: "Try again.",
  approach: "Count the tries.",
  files: [],
  openQuestions: [],
  digest: "d1",
  costUsd: 1,
  activeMs: 1000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

const REQUIREMENTS: RunRequirements = {
  runId: "run-1",
  summary: "Do not stop at once.",
  acceptanceCriteria: ["It retries twice."],
  constraints: [],
  outOfScope: [],
  openQuestions: ["Which failures?"],
  digest: "r1",
  costUsd: 1,
  activeMs: 1000,
  createdAt: NOW,
  approvedAt: null,
  approvedDigest: null,
  approvedEntry: null,
};

type Options = {
  /** 記録した設計。null は、読み戻せないとき。 */
  readonly design?: RunDesign | null;
  readonly requirements?: RunRequirements;
  /** 起動が投げる例外。省くと、答えを返す。 */
  readonly throws?: unknown;
  /** 答えの形が合わないか。 */
  readonly outOfShape?: boolean;
  /** 要点の役割が、すでに使った金額(米ドル)。 */
  readonly spentUsd?: number;
};

// 設計を記録した実行に、要点を頼む。
async function draw(options: Options = {}) {
  const base = fakeContext(NOW);
  const overviews = createFakeOverviews();
  const asked: { prompt: string; schema: string; purpose: string }[] = [];
  const opened: (readonly [string, SecondarySessionOptions | undefined])[] = [];
  const logged: unknown[][] = [];
  const unused = () => {
    throw new Error("the overview must only ask for an answer");
  };
  const session: AgentSession = {
    work: unused,
    read: unused,
    keepsCache: () => false,
    answerKeepingCache: unused,
    answer: async (prompt, schema, purpose) => {
      asked.push({ prompt, schema, purpose });
      if (options.throws !== undefined) throw options.throws;
      return {
        kind: "completed",
        totalCostUsd: 0.1,
        sessionId: "s",
        resultText: "",
        structuredOutput: {},
        durationMs: 0,
        rateLimit: null,
      };
    },
  };
  const thrown = await drawOverview(
    {
      ...base,
      usage: {
        ...base.usage,
        budgetLeft: () => 100,
        timeLeft: () => 100 * 60_000,
      },
      secondarySession: (role, sessionOptions) => {
        opened.push([role, sessionOptions]);
        return session;
      },
      deps: {
        ...base.deps,
        ...overviews,
        ...(options.outOfShape === true
          ? {
              designOverviewFormat: {
                ...overviews.designOverviewFormat,
                parse: () => undefined,
              },
            }
          : {}),
        runDesigns: {
          ...createFakeRunDesigns(),
          findByRun: () =>
            options.design === null ? undefined : (options.design ?? DESIGN),
        },
        runSessions: createFakeRunSessions([
          {
            runId: "run-1",
            role: "design_overview",
            sessionId: "o",
            settledCostUsd: 0,
            costUsd: options.spentUsd ?? 0,
            activeMs: 0,
          },
        ]),
        logError: (...line: unknown[]) => {
          logged.push(line);
        },
      },
    },
    options.requirements,
  ).then(
    () => undefined,
    (error: unknown) => error,
  );
  return { recorded: overviews.recorded, asked, opened, logged, thrown };
}

describe("drawOverview", () => {
  test("records the overview that the agent answered", async () => {
    expect((await draw()).recorded).toEqual([
      {
        runId: "run-1",
        overview: { ...PLAIN_OVERVIEW, requirementPoints: [] },
        createdAt: NOW,
      },
    ]);
  });

  test("records what cannot be undone as the design wrote it, when the answer lost it", async () => {
    const design = {
      ...DESIGN,
      decision: {
        irreversible: ["The notes are deleted."],
        personSteps: [],
        notDoing: [],
        alternatives: [],
      },
    };

    expect((await draw({ design })).recorded[0]?.overview.irreversible).toEqual(
      ["The notes are deleted."],
    );
  });

  test("asks once, as a plan, in the shape of an overview", async () => {
    expect((await draw()).asked).toEqual([
      {
        prompt: expect.stringContaining("Count the tries."),
        schema: '{"title":"overview"}',
        purpose: "plan",
      },
    ]);
  });

  test("opens a new session of its own role under its fixed limits", async () => {
    expect((await draw({ spentUsd: 0.2 })).opened).toEqual([
      [
        "design_overview",
        {
          cap: {
            budgetUsd: OVERVIEW_LIMITS.capUsd,
            timeMs: OVERVIEW_LIMITS.capMs,
          },
          fresh: true,
        },
      ],
    ]);
  });

  test("passes the requirements that are reviewed with the design", async () => {
    const { asked } = await draw({ requirements: REQUIREMENTS });

    expect(asked[0]?.prompt).toContain("It retries twice.");
  });

  const OPEN_DESIGN = { ...DESIGN, openQuestions: ["How many times?"] };

  test("asks about the points of the requirements first, then those of the design", async () => {
    const { asked } = await draw({
      design: OPEN_DESIGN,
      requirements: REQUIREMENTS,
    });

    expect(asked[0]?.prompt).toContain(
      "\n1. Which failures?\n2. How many times?\n",
    );
  });

  test("does not ask again about the points of requirements that a person approved", async () => {
    const { asked } = await draw({
      design: OPEN_DESIGN,
      requirements: { ...REQUIREMENTS, approvedAt: NOW, approvedDigest: "r1" },
    });

    expect(asked[0]?.prompt).toContain("\n1. How many times?\n");
  });

  test("asks for no figure when a mockup shows the screen", async () => {
    const { asked } = await draw({
      design: {
        ...DESIGN,
        mockup: { outcome: "drawn", reason: null, assumptions: [] },
      },
    });

    expect(asked).toMatchObject([
      {
        prompt: expect.stringContaining("別に作った見本"),
        schema: '{"title":"overview with a mockup"}',
      },
    ]);
  });

  test("passes the description, which may hold the reason for the change", async () => {
    const { asked } = await draw();

    expect(asked[0]?.prompt).toContain("<description-");
  });

  test.each<[string, RunDesign | null]>([
    ["has an overview", { ...DESIGN, overview: PLAIN_OVERVIEW }],
    ["cannot be read back", null],
  ])("asks for nothing when the design %s", async (_name, design) => {
    expect((await draw({ design })).asked).toEqual([]);
  });

  const LOG = "The overview of the design of run run-1 was not drawn:";
  const unexpected = new Error("the disk is full");

  test.each<[string, Options, unknown]>([
    ["the answer is out of shape", { outOfShape: true }, "reason=no_overview"],
    [
      "its limit is reached",
      { throws: new SessionCapReached("design_overview", "budget", "stage") },
      "reason=budget_cap",
    ],
    [
      "the usage limit is reached",
      { throws: new UsageLimitReached(null) },
      "reason=usage_limited",
    ],
    [
      "the agent fails",
      { throws: new RunFailure("agent_error", "the text of the agent") },
      "reason=agent_error kind=agent_error",
    ],
    ["something else fails", { throws: unexpected }, unexpected],
  ])("goes on without an overview when %s", async (_name, options, reason) => {
    const { recorded, logged, thrown } = await draw(options);

    expect([recorded, logged, thrown]).toEqual([
      [],
      [[LOG, reason]],
      undefined,
    ]);
  });

  test.each<[string, Error]>([
    ["a stop of the run", new RunStopped()],
    [
      "a changed extension",
      new RunFailure("extension_mismatch", "ext changed"),
    ],
  ])("lets %s through", async (_name, error) => {
    expect((await draw({ throws: error })).thrown).toBe(error);
  });
});
