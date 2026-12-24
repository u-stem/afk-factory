import { describe, expect, test } from "bun:test";

import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  RunFailure,
  type SecondarySessionOptions,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeReviewReaders,
  createFakeRunSessions,
  fakeContext,
  HEAD,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  partialReviewLines,
  readChange,
  type ReadingTarget,
} from "@/server/application/run-work-item-review-readers";
import { NO_MEASURE } from "@/server/application/split-parent-records";
import type { ReviewAspect } from "@/server/domain/review-aspect";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

const NOW = new Date("2026-12-24T09:00:00.000Z");
const AT = { runId: "run-1", headSha: HEAD };
const NOTHING = { costUsd: 0, activeMs: 0 };
const PATCH = "/data/runs/run-1/pre-pr-review.patch";

const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: undefined,
  durationMs: 0,
  rateLimit: null,
} as const;

// 読み手とまとめ役が、起こした順に行うこと。省いた欄は、何も使わず、指摘のない報告を返す。
type Act = {
  readonly costUsd?: number;
  readonly throws?: Error;
  readonly answers?: readonly unknown[];
};

const finding = (title: string, label = "must", aspect: string | null = null) =>
  ({
    path: "src/a.ts",
    line: 1,
    label,
    aspect,
    title,
    body: "It breaks.",
    checked: [],
  }) as const;

const reportOf = (
  summary: string,
  ...findings: readonly ReturnType<typeof finding>[]
) => ({ summary, findings, unverified: [], checked: [] });

function setUp(
  acts: readonly Act[],
  options: {
    readonly aspects?: readonly ReviewAspect[];
    readonly budgetLeft?: number;
    readonly target?: Partial<ReadingTarget>;
  } = {},
) {
  const readers = createFakeReviewReaders();
  const sessions = createFakeRunSessions([]);
  const opened: (SecondarySessionOptions | undefined)[] = [];
  const prompts: string[] = [];
  const readable: (readonly string[] | undefined)[] = [];
  const logged: string[] = [];
  let left = [...acts];
  const open = (options?: SecondarySessionOptions): AgentSession => {
    const [act = {}, ...rest] = left;
    left = rest;
    opened.push(options);
    let asked = 0;
    return {
      work: () => {
        throw new Error("a reader must not call work");
      },
      read: async (prompt, _purpose, files) => {
        prompts.push(prompt);
        readable.push(files);
        const row = sessions.rows()[0];
        sessions.save({
          runId: "run-1",
          role: "pre_review",
          sessionId: "s",
          settledCostUsd: 0,
          costUsd: (row?.costUsd ?? 0) + (act.costUsd ?? 0),
          activeMs: (row?.activeMs ?? 0) + 1000,
        });
        if (act.throws !== undefined) throw act.throws;
        return COMPLETED;
      },
      keepsCache: () => false,
      answerKeepingCache: () => {
        throw new Error("the cache is not kept");
      },
      answer: async (prompt) => {
        prompts.push(prompt);
        const answers = act.answers ?? [reportOf("Fine.")];
        const structuredOutput = answers[asked];
        asked += 1;
        return { ...COMPLETED, structuredOutput };
      },
    };
  };
  const context = fakeContext(NOW, {
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => 100 * 60_000,
    },
    secondarySession: (_role, sessionOptions) => open(sessionOptions),
    deps: {
      reviewReaders: readers,
      runSessions: sessions,
      reviewReport: REVIEW_REPORT_FORMAT,
      reviewCoordination: REVIEW_COORDINATION_FORMAT,
      git: {
        ...NO_GIT,
        readFile: async (_repository, _sha, path) =>
          path === "src/guard.ts" ? "a\nb\nc\n" : undefined,
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  const target: ReadingTarget = {
    head: HEAD,
    recorded: NOTHING,
    measure: {
      ...NO_MEASURE,
      acceptanceCriteria: ["The list is sorted"],
      constraints: ["Keep it fast"],
    },
    design: null,
    aspects: options.aspects ?? ["acceptance", "impact", "design", "security"],
    verifiedChecks: [],
    survivors: undefined,
    patchPath: PATCH,
    nameUses: null,
    combined: null,
    ...options.target,
  };
  return {
    read: () => readChange(context, target, () => {}),
    // 止めた後に、続きを読ませる。
    next: (more: readonly Act[]) => {
      left = [...more];
    },
    readers,
    outcomes: () =>
      readers
        .list(AT)
        .map(({ aspects, outcome }) => `${aspects.join("+")}: ${outcome}`),
    opened,
    prompts,
    readable,
    logged,
  };
}

const thrown = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

const titlesOf = (result: Awaited<ReturnType<typeof readChange>>) =>
  result.outcome === "reviewed"
    ? result.report.findings.map(({ title }) => title)
    : result.reason;

// 読み手3人が、指摘を1件ずつ挙げる。まとめ役の番号は、いつもの読み手が 1、設計が 2、攻撃が 3 になる。
const THREE: readonly Act[] = [
  { costUsd: 0.5, answers: [reportOf("Base.", finding("One"))] },
  { costUsd: 0.6, answers: [reportOf("Design.", finding("Two", "nits"))] },
  { costUsd: 0.7, answers: [reportOf("Attack.", finding("Three"))] },
];

const coordinated = (over: object = {}): Act => ({
  costUsd: 0.2,
  answers: [{ summary: "All in all.", merged: [], dropped: [], ...over }],
});

describe("readChange with the usual aspects only", () => {
  const usual = { aspects: ["acceptance", "impact"] } as const;

  test("reads with one reader and no coordinator", async () => {
    const world = setUp(
      [{ answers: [reportOf("Base.", finding("One"))] }],
      usual,
    );

    const result = await world.read();

    expect([titlesOf(result), world.opened.length, world.outcomes()]).toEqual([
      ["One"],
      1,
      ["acceptance+impact: finished"],
    ]);
  });

  test("asks for the report once more, and then gives up", async () => {
    const world = setUp([{ answers: ["x", "y"] }], usual);

    const result = await world.read();

    expect([result, world.prompts.length]).toEqual([
      { outcome: "failed", reason: "no_report" },
      3,
    ]);
  });
});

describe("readChange with more aspects", () => {
  test("opens a fresh session for each reader and for the coordinator", async () => {
    const world = setUp([...THREE, coordinated()]);

    await world.read();

    expect(world.opened.map((options) => options?.fresh)).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  test("caps each session on top of what the ones before it spent", async () => {
    const world = setUp([...THREE, coordinated()]);

    await world.read();

    expect(
      world.opened.map((options) => options?.cap?.budgetUsd?.toFixed(2)),
    ).toEqual(["2.00", "2.00", "2.60", "2.80"]);
  });

  test("records what each reader spent", async () => {
    const world = setUp([...THREE, coordinated()]);

    await world.read();

    expect(
      world.readers
        .list(AT)
        .map((one) =>
          one.outcome === "planned"
            ? one.outcome
            : [one.costUsd.toFixed(2), one.activeMs],
        ),
    ).toEqual([
      ["0.50", 1000],
      ["0.60", 1000],
      ["0.70", 1000],
    ]);
  });

  test("gives the findings of a reader with one aspect that aspect", async () => {
    const world = setUp([...THREE, coordinated()]);

    const result = await world.read();

    expect(
      result.outcome === "reviewed" &&
        result.report.findings.map(({ aspect }) => aspect),
    ).toEqual([null, "security", "design"]);
  });

  test("writes the summary of the coordinator and all the aspects that were read", async () => {
    const world = setUp([...THREE, coordinated()]);

    const result = await world.read();

    expect(result).toMatchObject({
      report: {
        summary: "All in all.",
        aspects: ["acceptance", "impact", "design", "security"],
      },
    });
  });

  test("leaves out and records the findings that the coordinator dropped", async () => {
    const world = setUp([
      ...THREE,
      coordinated({
        dropped: [
          { number: 1, reason: "Guarded.", path: "src/guard.ts", line: 2 },
        ],
      }),
    ]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.readers.findCoordination(AT)?.coordination,
    ]).toEqual([
      ["Three", "Two"],
      {
        outcome: "finished",
        dropped: [
          {
            finding: expect.objectContaining({ title: "One" }),
            reason: "Guarded.",
            path: "src/guard.ts",
            line: 2,
          },
        ],
      },
    ]);
  });

  test("keeps a must finding when the place that the coordinator names does not exist", async () => {
    const world = setUp([
      ...THREE,
      coordinated({
        dropped: [
          { number: 1, reason: "Guarded.", path: "src/gone.ts", line: 2 },
          { number: 3, reason: "Guarded.", path: null, line: null },
        ],
      }),
    ]);

    expect(titlesOf(await world.read())).toEqual(["One", "Three", "Two"]);
  });

  test("does not open the coordinator without a finding", async () => {
    const world = setUp([{}, {}, {}]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.opened.length,
      world.readers.findCoordination(AT),
    ]).toEqual([[], 3, undefined]);
  });

  test("goes on without the aspect of an added reader that failed", async () => {
    const world = setUp([
      THREE[0] ?? {},
      { throws: new SessionCapReached("pre_review", "budget", "cap") },
      THREE[2] ?? {},
      coordinated(),
    ]);

    const result = await world.read();

    expect([
      titlesOf(result),
      result.outcome === "reviewed" && result.report.aspects,
      world.outcomes(),
      world.logged,
    ]).toEqual([
      ["One", "Three"],
      ["acceptance", "impact", "security"],
      ["acceptance+impact: finished", "design: failed", "security: finished"],
      [
        "The design reader of the pre-PR review of run run-1 did not finish: reason=budget_cap",
      ],
    ]);
  });

  test("returns the report of the only reader that finished as it is", async () => {
    const failure = () => ({ throws: new RunFailure("agent_error", "x") });
    const world = setUp([THREE[0] ?? {}, failure(), failure()]);

    const result = await world.read();

    expect([titlesOf(result), world.opened.length]).toEqual([["One"], 3]);
  });

  test("fails when the reader of the usual aspects fails, without the others", async () => {
    const world = setUp([{ throws: new RunFailure("agent_error", "x") }]);

    const result = await world.read();

    expect([result, world.opened.length]).toEqual([
      { outcome: "failed", reason: "agent_error" },
      1,
    ]);
  });

  test("does not open an added reader when too little is left, and still coordinates", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 1.5 },
      coordinated(),
    ]);

    await world.read();

    expect([world.outcomes(), world.opened.length]).toEqual([
      [
        "acceptance+impact: finished",
        "design: finished",
        "security: not_started",
      ],
      3,
    ]);
  });

  test("uses the findings as they are when too little is left for the coordinator", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 2.5 },
    ]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.readers.findCoordination(AT)?.coordination,
    ]).toEqual([["One", "Two"], { outcome: "not_started" }]);
  });

  test("plans fewer readers when the run has little left", async () => {
    // PR の文を書かせる分を除くと、いつもの読み手と、まとめ役と、足した1人の分だけが残る。
    const world = setUp([], { budgetLeft: 4 });

    await world.read();

    expect(world.readers.list(AT)[0]?.aspects).toContain("security");
  });

  test("uses the findings as they are when the coordinator fails", async () => {
    const world = setUp([
      ...THREE,
      { throws: new RunFailure("agent_error", "x") },
    ]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.readers.findCoordination(AT)?.coordination,
      world.logged,
    ]).toEqual([
      ["One", "Three", "Two"],
      { outcome: "failed", reason: "agent_error" },
      [
        "The coordinator of the pre-PR review of run run-1 did not finish: reason=agent_error kind=agent_error",
      ],
    ]);
  });

  test("asks the coordinator once more, and then uses the findings as they are", async () => {
    const world = setUp([
      ...THREE,
      { answers: ["x", { summary: " ", merged: [], dropped: [] }] },
    ]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.readers.findCoordination(AT)?.coordination,
      world.prompts.at(-1)?.startsWith("前の答えは、決まった形では"),
    ]).toEqual([
      ["One", "Three", "Two"],
      { outcome: "failed", reason: "no_report" },
      true,
    ]);
  });

  test("has no report when nothing is left of the summary of the coordinator", async () => {
    // 逃がした改行は、読むときに改行に直して削る。
    const world = setUp([...THREE, coordinated({ summary: "\\n" })]);

    expect(await world.read()).toEqual({
      outcome: "failed",
      reason: "no_report",
    });
  });

  test("goes on from the reader that was stopped, with the same readers", async () => {
    const world = setUp([
      THREE[0] ?? {},
      { costUsd: 0.4, throws: new RunStopped() },
    ]);
    const stopped = await thrown(world.read());
    world.next([THREE[1] ?? {}, THREE[2] ?? {}, coordinated()]);

    const result = await world.read();

    expect([
      stopped instanceof RunStopped,
      titlesOf(result),
      world.opened.map((options) => options?.cap?.budgetUsd?.toFixed(2)),
    ]).toEqual([
      true,
      ["One", "Three", "Two"],
      // 止まった読み手と、その続きは、同じ上限を分け合う。
      ["2.00", "2.00", "2.00", "3.00", "3.20"],
    ]);
  });
});

describe("what readChange hands to each reader", () => {
  test("asks only the reader of the usual aspects to check the criteria", async () => {
    const world = setUp([{}, {}, {}]);

    await world.read();

    expect(
      [0, 2, 4].map((index) =>
        world.prompts[index]?.includes("条件ごとに満たしているかは、別の"),
      ),
    ).toEqual([false, true, true]);
  });

  test("tells the reader of the usual aspects what the others read for", async () => {
    const world = setUp([{}, {}, {}]);

    await world.read();

    expect(world.prompts[0]).toContain(
      "「設計した人」「攻撃する人」の立場は、別のエージェントが読みます。",
    );
  });

  test("lets every session read the patch", async () => {
    const world = setUp([...THREE, coordinated()]);

    await world.read();

    expect(world.readable).toEqual([[PATCH], [PATCH], [PATCH], [PATCH]]);
  });
});

describe("partialReviewLines", () => {
  test("writes nothing for a review that read every aspect", async () => {
    const world = setUp([...THREE, coordinated()]);
    await world.read();

    expect(partialReviewLines(world.readers, AT, false)).toEqual([]);
  });

  test("names the stances that were not read, and the coordinator that did not finish", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 2.5 },
    ]);
    await world.read();

    expect([
      partialReviewLines(world.readers, AT, false),
      partialReviewLines(world.readers, AT, true),
    ]).toEqual([
      [
        "PR 前のレビュー: 次の立場では読めませんでした（攻撃する人）",
        "PR 前のレビュー: 立場ごとの指摘を確かめてまとめる段を、終えられませんでした",
      ],
      [
        "PR 前のレビュー: PR を作ったとき、次の立場では読めませんでした（攻撃する人）",
        "PR 前のレビュー: PR を作ったとき、立場ごとの指摘を確かめてまとめる段を、終えられませんでした",
      ],
    ]);
  });
});
