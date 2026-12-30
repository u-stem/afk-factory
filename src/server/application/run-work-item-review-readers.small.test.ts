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
import type { CombinedChanges } from "@/server/application/run-work-item-siblings";
import { NO_MEASURE } from "@/server/application/split-parent-records";
import type { ReviewDesign } from "@/server/domain/origin-request";
import type { ReviewAspect } from "@/server/domain/review-aspect";
import type { StageLimits } from "@/server/domain/stage-limits";
import { REVIEW_COORDINATION_FORMAT } from "@/server/infrastructure/review-coordination";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

const NOW = new Date("2026-12-24T09:00:00.000Z");
const AT = { runId: "run-1", headSha: HEAD };
const PATCH = "/data/runs/run-1/pre-pr-review.patch";

// 残りが足りないときの動きを確かめるために、全員が上限まで使うと足りない額にする。既定を変えても、確かめる中身を変えないため、既定は使わない。
const TIGHT_TOTAL = { capUsd: 6, capMs: 22 * 60_000 };
const READER_CAP = { capUsd: 2, capMs: 10 * 60_000 };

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
  readonly activeMs?: number;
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

const DESIGN: ReviewDesign = {
  design: {
    summary: "Add a search box",
    approach: "Filter the list.",
    files: [],
    openQuestions: [],
  },
  sections: ["screen"],
  shared: false,
};

function setUp(
  acts: readonly Act[],
  options: {
    readonly aspects?: readonly ReviewAspect[];
    readonly budgetLeft?: number;
    readonly timeLeft?: number;
    /** 工程の上限のうち、既定から変えるもの。 */
    readonly limits?: Partial<StageLimits>;
    /** 1人目が読んだ後の、実行の残り。省けば、減らない。 */
    readonly leftAfterFirst?: {
      readonly budgetUsd: number;
      readonly timeMs: number;
    };
    /** この先頭より前のレビューが使った金額。 */
    readonly recordedUsd?: number;
    readonly target?: Partial<ReadingTarget>;
  } = {},
) {
  const readers = createFakeReviewReaders();
  const recordedUsd = options.recordedUsd ?? 0;
  const sessions = createFakeRunSessions([
    {
      runId: "run-1",
      role: "pre_review",
      sessionId: "old",
      settledCostUsd: 0,
      costUsd: recordedUsd,
      activeMs: 0,
    },
  ]);
  const opened: (SecondarySessionOptions | undefined)[] = [];
  const prompts: string[] = [];
  const readable: (readonly string[] | undefined)[] = [];
  const logged: string[] = [];
  const afterFirst = () =>
    prompts.length > 0 ? options.leftAfterFirst : undefined;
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
          activeMs: (row?.activeMs ?? 0) + (act.activeMs ?? 1000),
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
    methods: [{ name: "afk-review-security.md", content: "Look at our keys." }],
    stageLimits: {
      ...fakeContext(NOW).stageLimits,
      prePrReview: READER_CAP,
      prePrReviewTotal: TIGHT_TOTAL,
      ...options.limits,
    },
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () => afterFirst()?.budgetUsd ?? options.budgetLeft ?? 100,
      timeLeft: () => afterFirst()?.timeMs ?? options.timeLeft ?? 100 * 60_000,
    },
    secondarySession: (_role, sessionOptions) => open(sessionOptions),
    deps: {
      reviewReaders: readers,
      runSessions: sessions,
      reviewReport: REVIEW_REPORT_FORMAT,
      reviewCoordination: REVIEW_COORDINATION_FORMAT,
      git: {
        ...NO_GIT,
        // 変更を適用した後のコミットにだけあるファイル。
        readFile: async (_repository, sha, path) =>
          sha === HEAD && path === "src/guard.ts" ? "a\nb\nc\n" : undefined,
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  const target: ReadingTarget = {
    head: HEAD,
    recorded: { costUsd: recordedUsd, activeMs: 0 },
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
    hiddenCharacters: 0,
    nameUses: null,
    combined: null,
    mockupFile: undefined,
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

// 最後に着いたサブタスクに渡す、ほかのサブタスクの変更。
const COMBINED: CombinedChanges = {
  siblings: [
    {
      order: 2,
      title: "List",
      file: "/data/sibling.patch",
      lines: 3,
      hiddenCharacters: 0,
    },
  ],
  criteria: [],
  impact: "",
  nameUses: null,
};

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

  test("tells every session how many hidden characters the patch has", async () => {
    const world = setUp([...THREE, coordinated()], {
      target: { hiddenCharacters: 3 },
    });

    await world.read();

    // 読む頼みと、報告を書く頼みが、起動ごとに1つずつ並ぶ。
    expect(
      world.prompts.filter((prompt) =>
        prompt.includes("見えない文字が3個あります。"),
      ),
    ).toHaveLength(4);
  });

  test("caps each session on top of what the ones before it spent", async () => {
    const world = setUp([...THREE, coordinated()]);

    await world.read();

    expect(
      world.opened.map((options) => options?.cap?.budgetUsd?.toFixed(2)),
    ).toEqual(["2.00", "2.50", "3.10", "3.80"]);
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
        merged: [],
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
      result.outcome === "reviewed" && result.report.unverified,
      world.outcomes(),
      world.logged,
    ]).toEqual([
      ["One", "Three"],
      ["acceptance", "impact", "security"],
      ["次の立場では、読み終えられませんでした: 設計した人"],
      ["acceptance+impact: finished", "design: failed", "security: finished"],
      [
        "The design reader of the pre-PR review of run run-1 did not finish: reason=budget_cap",
      ],
    ]);
  });

  test("returns the report of the only reader that finished, with what was not read", async () => {
    const failure = () => ({ throws: new RunFailure("agent_error", "x") });
    const world = setUp([THREE[0] ?? {}, failure(), failure()]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.opened.length,
      result.outcome === "reviewed" && result.report.unverified,
    ]).toEqual([
      ["One"],
      3,
      ["次の立場では、読み終えられませんでした: 設計した人、攻撃する人"],
    ]);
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
      { ...THREE[1], costUsd: 3.6 },
    ]);

    const result = await world.read();

    expect([
      titlesOf(result),
      world.readers.findCoordination(AT)?.coordination,
    ]).toEqual([["One", "Two"], { outcome: "not_started" }]);
  });

  test("plans fewer readers when the run has little left", async () => {
    // 指摘の直しと PR の文の分(2ドルと20分)を除くと、いつもの読み手と、まとめ役と、足した1人の分だけが残る。
    const planned = [
      { budgetLeft: 2 + 2 + 0.9 * 2 },
      { timeLeft: (20 + 5 + 1.4 * 2) * 60_000 },
    ].map(async (left) => {
      const world = setUp([], left);
      await world.read();
      return world.readers.list(AT).map(({ aspects }) => aspects.join("+"));
    });

    expect(await Promise.all(planned)).toEqual([
      ["acceptance+impact+security", "design"],
      ["acceptance+impact+security", "design"],
    ]);
  });

  test("plans more readers when the cap of the fix was lowered", async () => {
    // 直しに残す分が1.5米ドルから0.5米ドルに減るので、既定では2人の残りで、3人になる。
    const world = setUp([], {
      budgetLeft: 2 + 2 + 0.9 * 2,
      limits: { prePrFix: { capUsd: 0.5, capMs: 15 * 60_000 } },
    });

    await world.read();

    expect(world.readers.list(AT)).toHaveLength(3);
  });

  test("has enough by default for four readers and the coordinator at their caps", async () => {
    const { prePrReview, prePrReviewTotal } = fakeContext(NOW).stageLimits;
    const world = setUp(
      [
        { ...THREE[0], costUsd: 4 },
        { ...THREE[1], costUsd: 4 },
        { ...THREE[2], costUsd: 4 },
        { costUsd: 4 },
        coordinated(),
      ],
      {
        aspects: ["acceptance", "impact", "design", "ui", "security"],
        limits: { prePrReview, prePrReviewTotal },
      },
    );

    await world.read();

    expect(
      world.opened.map((options) => options?.cap?.budgetUsd?.toFixed(2)),
    ).toEqual(["4.00", "8.00", "12.00", "16.00", "18.00"]);
  });

  test("shares the total that was set among the readers", async () => {
    const world = setUp(
      [
        { ...THREE[0], costUsd: 1.5 },
        { ...THREE[1], costUsd: 0.8 },
        coordinated(),
      ],
      {
        limits: {
          prePrReview: { capUsd: 1.5, capMs: 8 * 60_000 },
          prePrReviewTotal: { capUsd: 5, capMs: 22 * 60_000 },
        },
      },
    );

    await world.read();

    // 5 - 2.3 - 2 = 0.7 では、3人目を起こさない。ほかのテストの6米ドルなら、起こす。
    expect([
      world.outcomes().at(-1),
      world.opened[0]?.cap?.budgetUsd,
      world.opened[0]?.cap?.timeMs,
    ]).toEqual(["security: not_started", 1.5, 8 * 60_000]);
  });

  test("caps an added reader at what is left after the coordinator", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 0.8 },
      { ...THREE[2] },
      coordinated(),
    ]);

    await world.read();

    // 6 - 2.8 - 2 = 1.2 が、3人目の残りである。
    expect(world.opened[2]?.cap?.budgetUsd?.toFixed(2)).toBe("4.00");
  });

  test("says that the stage, not the run, narrowed the cap of an added reader", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2, activeMs: 10 * 60_000 },
      { ...THREE[1], costUsd: 0.8, activeMs: 3.5 * 60_000 },
      { ...THREE[2] },
      coordinated(),
    ]);

    await world.read();

    // 全体の残り(1.2米ドルと3.5分)が、1人の上限(2米ドルと10分)より小さい。実行の残りは、十分にある。
    expect(world.opened[2]?.cap).toEqual({
      budgetUsd: expect.closeTo(2.8 + 1.2),
      timeMs: (13.5 + 3.5) * 60_000,
    });
  });

  test("says for the money and the time that the run narrowed the cap of an added reader", async () => {
    const world = setUp([...THREE, coordinated()], {
      leftAfterFirst: { budgetUsd: 5.2, timeMs: 29 * 60_000 },
    });

    await world.read();

    // 直しと PR の文(2米ドルと20分)と、まとめ役(2米ドルと5分)を引いた残りが、1人の上限(2米ドルと10分)より小さい。
    expect(world.opened.slice(0, 2).map((one) => one?.cap?.runBound)).toEqual([
      undefined,
      ["budget", "time"],
    ]);
  });

  test("does not count what the reviews of the heads before this one spent", async () => {
    const world = setUp([...THREE, coordinated()], { recordedUsd: 4 });

    await world.read();

    expect([
      world.outcomes().every((one) => one.endsWith("finished")),
      world.opened.map((options) => options?.cap?.budgetUsd?.toFixed(2)),
    ]).toEqual([true, ["6.00", "6.50", "7.10", "7.80"]]);
  });

  test("opens the coordinator with what is left when a reader went a little over", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 2.2 },
      coordinated(),
    ]);

    await world.read();

    expect(
      world.opened.map((options) => options?.cap?.budgetUsd?.toFixed(2)),
    ).toEqual(["2.00", "4.00", "6.00"]);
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
      ["2.00", "2.50", "2.50", "3.50", "4.20"],
    ]);
  });
});

describe("readChange after a pause", () => {
  const stop = (costUsd: number): Act => ({
    costUsd,
    throws: new RunStopped(),
  });

  test("does not take what the stopped reader spent off its cap twice", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 0.5 },
      stop(0.4),
    ]);
    await thrown(world.read());
    world.next([THREE[2] ?? {}, coordinated()]);

    await world.read();

    // 前の2人の2.5に、まとめ役の分を除いた残りの1.5を足した値で、止まる前と同じである。
    expect(
      world.opened.slice(2, 4).map((one) => one?.cap?.budgetUsd?.toFixed(2)),
    ).toEqual(["4.00", "4.00"]);
  });

  test("puts down what a reader spent before the pause when it is not opened again", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 0.8 },
      stop(0.3),
    ]);
    await thrown(world.read());
    world.next([coordinated()]);

    await world.read();

    const last = world.readers.list(AT)[2];
    expect([
      last?.outcome,
      last?.outcome !== "planned" && last?.costUsd.toFixed(2),
      world.opened.at(-1)?.cap?.budgetUsd?.toFixed(2),
    ]).toEqual(["not_started", "0.30", "5.10"]);
  });

  test("goes on with the coordinator under the cap it had before the pause", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 1.5 },
      stop(0.4),
    ]);
    await thrown(world.read());
    world.next([coordinated()]);

    await world.read();

    expect([
      world.opened.slice(2).map((one) => one?.cap?.budgetUsd?.toFixed(2)),
      world.readers.findCoordination(AT)?.costUsd.toFixed(2),
    ]).toEqual([["5.50", "5.50"], "0.60"]);
  });

  test("puts down what the coordinator spent before the pause when it is not opened again", async () => {
    const world = setUp([
      { ...THREE[0], costUsd: 2 },
      { ...THREE[1], costUsd: 1.5 },
      stop(2.2),
    ]);
    await thrown(world.read());

    await world.read();

    expect(world.readers.findCoordination(AT)).toEqual({
      coordination: { outcome: "not_started" },
      costUsd: expect.closeTo(2.2),
      activeMs: 1000,
    });
  });
});

describe("what readChange hands to each reader", () => {
  test("hands the design, the mutants and the other changes to one reader each", async () => {
    const world = setUp([{}, {}, {}], {
      target: {
        design: {
          design: {
            summary: "Add a search box",
            approach: "Filter the list.",
            files: [],
            openQuestions: [],
          },
          sections: [],
          shared: false,
        },
        survivors: {
          mutants: [
            {
              path: "src/a.ts",
              start: { line: 1, column: 1 },
              end: { line: 1, column: 2 },
              mutator: "M",
              original: "x",
              replacement: "y",
            },
          ],
          omitted: 0,
        },
        combined: COMBINED,
      },
    });

    await world.read();

    expect(
      [
        "Filter the list.",
        "<surviving-mutants-",
        "レビューに着いた最後のサブタスクです。",
      ].map((part) =>
        [0, 2, 4].map((index) => world.prompts[index]?.includes(part)),
      ),
    ).toEqual([
      [false, true, false],
      [true, false, false],
      [true, false, false],
    ]);
  });

  test("hands the mockup, with the design, only to the readers of the design and the screens", async () => {
    const world = setUp([{}, {}, {}, {}], {
      aspects: ["acceptance", "impact", "design", "ui", "security"],
      target: { design: DESIGN, mockupFile: "/data/runs/run-1/mockup.html" },
    });

    await world.read();

    const readers = world.prompts.filter((prompt) =>
      prompt.includes("パッチのファイル("),
    );
    expect(
      readers.map((prompt) => [
        prompt.includes("/data/runs/run-1/mockup.html"),
        prompt.includes("Filter the list."),
      ]),
    ).toEqual([
      [false, false],
      [true, true],
      [false, false],
      [true, true],
    ]);
  });

  test("hands the mockup to a single reader of every aspect", async () => {
    const world = setUp([{}], {
      aspects: ["acceptance", "impact", "ui"],
      budgetLeft: 2.6,
      target: { design: DESIGN, mockupFile: "/data/runs/run-1/mockup.html" },
    });

    await world.read();

    expect([
      world.prompts[0]?.includes("/data/runs/run-1/mockup.html"),
      world.readable[0],
    ]).toEqual([true, [PATCH, "/data/runs/run-1/mockup.html"]]);
  });

  test("asks only the reader of the usual aspects for a line on each criterion", async () => {
    const world = setUp([{}, {}, {}]);

    await world.read();

    expect(
      [1, 3, 5].map((index) =>
        world.prompts[index]?.includes("条件ごとに1行ずつ"),
      ),
    ).toEqual([true, false, false]);
  });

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

  test("hands the method files of the run to the reader of the aspect", async () => {
    const world = setUp([{}, {}, {}]);
    await world.read();

    expect(
      world.prompts.some((prompt) =>
        prompt.includes("攻撃する人です。\n    Look at our keys."),
      ),
    ).toBe(true);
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
      { ...THREE[1], costUsd: 3.6 },
    ]);
    await world.read();

    expect([
      partialReviewLines(world.readers, AT, false),
      partialReviewLines(world.readers, AT, true),
    ]).toEqual([
      [
        "PR 前のレビュー: 次の立場では読めませんでした（攻撃する人）",
        "PR 前のレビュー: 立場ごとの指摘を確認してまとめる段を、終えられませんでした",
      ],
      [
        "PR 前のレビュー: PR を作ったとき、次の立場では読めませんでした（攻撃する人）",
        "PR 前のレビュー: PR を作ったとき、立場ごとの指摘を確認してまとめる段を、終えられませんでした",
      ],
    ]);
  });
});
