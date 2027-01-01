import { describe, expect, test } from "bun:test";

import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { ReviewReaderRepository } from "@/server/application/ports/review-reader-repository";
import type { RunSession } from "@/server/application/ports/run-session-repository";
import { RunStopped } from "@/server/application/run-control";
import {
  type AgentSession,
  type RunContext,
  RunFailure,
  RunPaused,
  type SecondarySessionOptions,
  SessionCapReached,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  BRANCH,
  createFakeMutationTests,
  createFakePrePrReviews,
  createFakeReviewReaders,
  createFakeRunRequirements,
  createFakeRunSessions,
  fakeContext,
  HEAD,
  NO_GIT,
  START,
} from "@/server/application/run-work-item-context.test-support";
import { reviewBeforePullRequest } from "@/server/application/run-work-item-pre-review";
import { createFakeSplitChild } from "@/server/application/split-parent.test-support";
import type { ChangeSummary } from "@/server/domain/change-summary";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { FlowPattern } from "@/server/domain/flow-pattern";
import type { LaunchPurpose } from "@/server/domain/launch-purpose";
import type { MutationTest } from "@/server/domain/mutation-test";
import {
  PRE_PR_REVIEW_LIMITS,
  type PrePrReview,
} from "@/server/domain/pre-pr-review";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { RunRequirements } from "@/server/domain/requirements";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import type { StageLimit } from "@/server/domain/stage-cap";
import type { WorkItemKind } from "@/server/domain/work-item";
import type { SplitSibling } from "@/server/domain/work-item-split";

// 取り込んだ、既定のブランチの先頭。
const TAKEN_IN = "d".repeat(40);
const NOW = new Date("2026-12-09T09:00:00.000Z");
const OTHER_HEAD = "d".repeat(40);

const ENTRY: TreeDiffEntry = {
  status: "M",
  path: "src/a.ts",
  oldMode: "100644",
  newMode: "100644",
  oldOid: null,
  newOid: null,
  added: 1,
  deleted: 0,
};

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Looks fine.",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: HEAD,
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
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

// 注意が必要な変更を含む要約の値。
const CAUTION = {
  flags: [{ kind: "migrations", count: 1 }],
} as const satisfies Partial<ChangeSummary>;

type Options = {
  /** 設定の「PR 前のレビュー」。省くと入。 */
  readonly on?: boolean;
  readonly kind?: WorkItemKind;
  /** 変更の要約のうち、既定と違う値。省くと、要約を作れなかった実行(undefined)。 */
  readonly summary?: Partial<ChangeSummary>;
  /** 実装の実行が、このコミットで通した検証。省くと、設定に検証がない。 */
  readonly verifiedChecks?: readonly { readonly name: string }[];
  /** 実行の金額の残り(米ドル)。省くと、十分。数でなく Error なら、残りを数えるものが、その失敗を投げる。 */
  readonly budgetLeft?: number | Error;
  readonly timeLeft?: number | Error;
  /** レビューの読み手1人の上限。省くと、既定。 */
  readonly limit?: StageLimit;
  readonly initial?: readonly PrePrReview[];
  readonly roleRow?: RunSession;
  /** 報告を頼む起動ごとの答え。省くと、形に沿った報告を返す。 */
  readonly answers?: readonly (
    { readonly structured: unknown } | { readonly throws: Error }
  )[];
  readonly readThrows?: Error;
  readonly patchThrows?: Error;
  /** パッチにある、見えない文字の数。省くと 0。 */
  readonly hiddenCharacters?: number;
  /** 読む起動のキャッシュを読めるか。真なら、報告を文で答える。省くと、読めない。 */
  readonly keeps?: boolean;
  /** 報告を頼む起動が、役割の行に足す金額と時間。 */
  readonly spend?: { readonly costUsd: number; readonly activeMs: number };
  /** 報告を頼む起動が、足した後に、一時停止や中止で中断するか。 */
  readonly interrupt?: boolean;
  /** 起動が、渡された上限に達したら、`SessionCapReached` を投げるか。実際の数えるものと同じ働きにする。 */
  readonly enforceCap?: boolean;
  /** 読む起動が知らせる、作業のフォルダの外を読んだ数。省くと、確かめが得られなかった起動になる。 */
  readonly outside?: number;
  readonly stopBeforePatch?: boolean;
  /** 設定が、ミューテーションテストのコマンドを持つ。`no report` は、報告を書かない。`stuck` は、作業のフォルダを戻せない。 */
  readonly mutation?: true | "no report" | "stuck";
  /** 既定のブランチを取り込んだ実行にする。今は修正の実行だけが取り込み、PR 前のレビューを行わないので、範囲の起点を確かめるためだけに使う。 */
  readonly takenIn?: boolean;
  /** はじめから持つ、ミューテーションテストの記録。省くと、ない。 */
  readonly initialMutations?: readonly MutationTest[];
  /** 実行のパターン。省くと、`requirements` があれば要件から始めるパターン、なければ種別の既定。 */
  readonly pattern?: FlowPattern;
  /** はじめから持つ、実行の要件。省くと、要件の段階を通っていない実行。 */
  readonly requirements?: Pick<
    RunRequirements,
    "acceptanceCriteria" | "approvedAt" | "approvedDigest" | "digest"
  >;
  /** 読み手の記録。省くと、空である。 */
  readonly readers?: ReviewReaderRepository;
  /** 設計で分けたサブタスクの実行にする。値は、着いたときに読む、ほかのサブタスク。 */
  readonly siblings?: readonly SplitSibling[];
};

function setUp(options: Options = {}) {
  const reviews = createFakePrePrReviews(options.initial);
  const mutationTests = createFakeMutationTests(options.initialMutations);
  const sessions = createFakeRunSessions(
    options.roleRow === undefined ? [] : [options.roleRow],
  );
  const calls: string[] = [];
  const purposes: LaunchPurpose[] = [];
  const opened: {
    role: SecondarySessionRole;
    options: SecondarySessionOptions | undefined;
  }[] = [];
  const prompts: string[] = [];
  const readable: (readonly string[] | undefined)[] = [];
  const patches: {
    repository: string;
    from: string;
    to: string;
    file: string;
  }[] = [];
  const logged: string[] = [];
  const parsed: unknown[] = [];
  const child =
    options.siblings === undefined
      ? undefined
      : createFakeSplitChild({
          run: fakeContext(NOW).run,
          siblings: options.siblings,
        });
  let ask = 0;
  // 実行の途中で、起動ごとの足す分と中断を変えられるように、変えられる入れ物に持つ。
  const plan = {
    spend: options.spend,
    interrupt: options.interrupt ?? false,
  };
  const checkCap = () => {
    const budget = opened.at(-1)?.options?.cap?.budgetUsd;
    const row = sessions.rows()[0];
    if (!options.enforceCap || budget === undefined || row === undefined) {
      return;
    }
    if (row.costUsd >= budget) {
      throw new SessionCapReached("pre_review", "budget", "cap");
    }
  };
  const session: AgentSession = {
    work: () => {
      throw new Error("the pre-PR review must not call work");
    },
    read: async (prompt, purpose, readableFiles) => {
      purposes.push(purpose);
      calls.push("read");
      prompts.push(prompt);
      readable.push(readableFiles);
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
      checkCap();
      return COMPLETED;
    },
    answerKeepingCache: async (prompt, purpose) => {
      purposes.push(purpose);
      calls.push("answerKeepingCache");
      prompts.push(prompt);
      const planned = options.answers?.[ask] ?? { structured: { ok: true } };
      ask += 1;
      if ("throws" in planned) throw planned.throws;
      return {
        ...COMPLETED,
        structuredOutput: undefined,
        resultText: `\`\`\`json\n${JSON.stringify(planned.structured)}\n\`\`\``,
      };
    },
    keepsCache: () => options.keeps === true,
    answer: async (prompt, _schema, purpose) => {
      purposes.push(purpose);
      calls.push("answer");
      prompts.push(prompt);
      const planned = options.answers?.[ask] ?? { structured: { ok: true } };
      ask += 1;
      if ("throws" in planned) throw planned.throws;
      checkCap();
      if (plan.spend !== undefined) {
        const row = sessions.rows()[0];
        sessions.save({
          runId: "run-1",
          role: "pre_review",
          sessionId: "s",
          settledCostUsd: row?.settledCostUsd ?? 0,
          costUsd: (row?.costUsd ?? 0) + plan.spend.costUsd,
          activeMs: (row?.activeMs ?? 0) + plan.spend.activeMs,
        });
      }
      checkCap();
      if (plan.interrupt) throw new RunStopped();
      return { ...COMPLETED, structuredOutput: planned.structured };
    },
  };
  const base = fakeContext(NOW, {
    stageLimits: {
      ...fakeContext(NOW).stageLimits,
      ...(options.limit === undefined ? {} : { prePrReview: options.limit }),
    },
    item: { ...fakeContext(NOW).item, kind: options.kind ?? "feature" },
    ...(options.takenIn === true
      ? {
          resolution: {
            headSha: START,
            targetSha: TAKEN_IN,
            conflicts: [],
            identity: { name: "A", email: "a@example.com" },
          },
        }
      : {}),
    run: {
      ...fakeContext(NOW).run,
      pattern:
        options.pattern ??
        (options.requirements === undefined ? null : "requirements_first"),
    },
    usage: {
      ...fakeContext(NOW).usage,
      budgetLeft: () => {
        if (options.budgetLeft instanceof Error) throw options.budgetLeft;
        return options.budgetLeft ?? 100;
      },
      timeLeft: () => {
        if (options.timeLeft instanceof Error) throw options.timeLeft;
        return options.timeLeft ?? 100 * 60_000;
      },
      runCommand: async () => {
        calls.push("mutate");
        return { ok: true, output: "" };
      },
    },
    ...(options.mutation === undefined
      ? {}
      : {
          config: {
            setup: [],
            checks: [],
            mutation: { run: "bun mutate" },
            prTemplate: null,
            protectedPaths: [],
            workflowChanges: "hold" as const,
          },
        }),
    secondarySession: (role, sessionOptions) => {
      opened.push({ role, options: sessionOptions });
      return session;
    },
    deps: {
      settings: {
        get: () => ({
          ...DEFAULT_FACTORY_SETTINGS,
          prePrReview: options.on ?? true,
        }),
      },
      prePrReviews: reviews,
      ...(options.readers === undefined
        ? {}
        : { reviewReaders: options.readers }),
      mutationTests,
      mutationReport: {
        read: async () =>
          options.mutation === "no report"
            ? { kind: "missing" }
            : {
                kind: "report",
                mutants: [
                  {
                    path: "src/a.ts",
                    status: "Survived",
                    mutatorName: "M",
                    location: {
                      start: { line: 1, column: 1 },
                      end: { line: 1, column: 2 },
                    },
                    replacement: "y",
                  },
                ],
              },
      },
      log: () => {},
      runRequirements: createFakeRunRequirements(
        options.requirements === undefined
          ? []
          : [
              {
                runId: "run-1",
                summary: "Readers can search the posts by title",
                constraints: ["Keep the list under one second"],
                outOfScope: [],
                openQuestions: [],
                costUsd: 0,
                activeMs: 0,
                createdAt: NOW,
                approvedEntry: null,
                ...options.requirements,
              },
            ],
      ),
      ...child?.deps,
      runSessions: sessions,
      git: {
        ...NO_GIT,
        writeTextDiff: async (repository, from, to, file) => {
          // ほかのサブタスクの変更も、同じ関数で書く。
          if (!file.endsWith("/pre-pr-review.patch")) return "";
          calls.push("writePatch");
          patches.push({ repository, from, to, file });
          if (options.patchThrows !== undefined) throw options.patchThrows;
          return "\u200b".repeat(options.hiddenCharacters ?? 0);
        },
        // 使用箇所を集める範囲と、変えた行を読む範囲を見分けるため、起点によって、宣言を変えた差分を返す。
        textDiff: async (_repository, from) =>
          `--- a/src/a.ts\n+++ b/src/a.ts\n@@ -${from === TAKEN_IN ? 1 : "0,0"} +1 @@\n+${from === TAKEN_IN ? "const isReady = 1;\n-const isReady = 0;" : "x"}\n`,
        nameUses: async (_repository, commit, names) =>
          names.map((name) => ({ name, path: `src/${commit}.ts`, line: 7 })),
        currentBranch: async () => BRANCH,
        branchHead: async () => HEAD,
        isClean: async () => options.mutation !== "stuck",
        restoreWorktree: async () => {
          throw new Error("index.lock");
        },
        readTreeFile: async () => ({ kind: "text", text: "x\n" }),
      },
      reviewReport: {
        jsonSchema: '{"type":"object"}',
        parse: (value, facts) => {
          parsed.push(facts);
          return value !== null &&
            typeof value === "object" &&
            "ok" in value &&
            value.ok === true
            ? { ...REPORT, headSha: facts.headSha }
            : undefined;
        },
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  const context: RunContext = options.stopBeforePatch
    ? {
        ...base,
        stop: {
          ...base.stop,
          check: () => {
            throw new RunStopped();
          },
        },
      }
    : base;
  return {
    // 差分を渡さなければ、1件の差分にする。undefined を渡すと、差分を読めなかった実行になる。
    run: (
      head = HEAD,
      ...given: readonly (readonly TreeDiffEntry[] | undefined)[]
    ) =>
      reviewBeforePullRequest(
        context,
        head,
        given.length === 0 ? [ENTRY] : given[0],
        options.summary && {
          fileCount: 1,
          addedLines: 0,
          deletedLines: 0,
          binaryFileCount: 0,
          productionLines: null,
          flags: [],
          ...options.summary,
        },
        options.verifiedChecks ?? [],
      ),
    reviews,
    mutationTests,
    sessions,
    calls,
    purposes,
    opened,
    prompts,
    readable,
    plan,
    patches,
    logged,
    parsed,
    arrivals: child?.arrivals,
  };
}

// 役割の行。まだ記録していない分を含む、役割の合計。
function roleRowOf(costUsd: number, activeMs: number): RunSession {
  return {
    runId: "run-1",
    role: "pre_review",
    sessionId: "old",
    costUsd,
    settledCostUsd: 0,
    activeMs,
  };
}

// 別の先頭のコミットの、レビューした記録。
function recordOf(
  headSha: string,
  costUsd: number,
  activeMs: number,
): PrePrReview {
  return {
    runId: "run-1",
    headSha,
    outcome: "reviewed",
    reason: null,
    report: { ...REPORT, headSha },
    costUsd,
    activeMs,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: NOW,
  };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("reviewBeforePullRequest after a pause with little left", () => {
  const AT = { runId: "run-1", headSha: HEAD };

  // 1人目が終えた後か、終える前に止まり、実行の残りが、レビューの上限に足りなくなった実行。
  async function resumed(finished: boolean) {
    const readers = createFakeReviewReaders();
    readers.plan(AT, [["acceptance", "impact"], ["design"]], NOW);
    if (finished) {
      readers.finish(AT, {
        index: 0,
        aspects: ["acceptance", "impact"],
        costUsd: 0.5,
        activeMs: 1000,
        outcome: "finished",
        reason: null,
        report: { ...REPORT, summary: "Found before the pause." },
      });
    }
    const world = setUp({ budgetLeft: 1, readers });
    await world.run();
    return world.reviews.rows()[0];
  }

  test("keeps what a reader found before the pause", async () => {
    expect(await resumed(true)).toMatchObject({
      outcome: "reviewed",
      report: { summary: "Found before the pause." },
    });
  });

  test("skips when no reader has finished", async () => {
    expect(await resumed(false)).toMatchObject({
      outcome: "skipped",
      reason: "budget_short",
    });
  });
});

describe("reviewBeforePullRequest and the uses of the changed names", () => {
  test("hands the uses of the names that changed since the commit that was taken in", async () => {
    const world = setUp({ takenIn: true });

    await world.run();

    expect(world.prompts[0]).toContain(`isReady: src/${HEAD}.ts:7`);
  });

  test("hands nothing when no declaration changed", async () => {
    const world = setUp();

    await world.run();

    expect(world.prompts[0]).not.toContain("<name-uses-");
  });
});

describe("reviewBeforePullRequest with a mutation command", () => {
  // レビューの直前に、コマンドを流す文脈。`calls` は、コマンドと、レビューの起動の順である。
  const MUTATION = { mutation: true } as const;

  test("runs the command right before the review", async () => {
    const world = setUp(MUTATION);

    await world.run();

    expect(world.calls).toEqual(["mutate", "writePatch", "read", "answer"]);
  });

  test("hands the survivors to the review", async () => {
    const world = setUp(MUTATION);

    await world.run();

    expect(world.prompts[0]).toContain(
      '{"path":"src/a.ts","start":"1:1","end":"1:2","mutator":"M","original":"x","replacement":"y"}',
    );
  });

  test("reviews without the survivors when the command had no result", async () => {
    const world = setUp({ mutation: "no report" });

    await world.run();

    expect([
      world.prompts[0]?.includes("surviving-mutants"),
      world.reviews.rows().map((review) => review.outcome),
    ]).toEqual([false, ["reviewed"]]);
  });

  test.each([
    ["the setting is off", { on: false }],
    ["the commit was reviewed", { initial: [recordOf(HEAD, 1, 1)] }],
    ["the review is skipped", { budgetLeft: 0 }],
  ])("does not run the command when %s", async (_case, options) => {
    const world = setUp({ ...MUTATION, ...options });

    await world.run();

    expect(world.calls).toEqual([]);
  });

  // 流さなかったことの記録。
  const NOT_RUN: MutationTest = {
    runId: "run-1",
    headSha: HEAD,
    createdAt: NOW,
    state: "finished",
    outcome: "no_result",
    reason: "review_not_run",
    mutantCount: null,
    handedCount: null,
  };
  const NOT_REVIEWED = [
    ["the setting is off", { on: false }],
    ["the review is skipped", { budgetLeft: 0 }],
    ["the pattern has no review", { pattern: "setup" }],
  ] as const;

  test.each(NOT_REVIEWED)(
    "records that no review ran when %s",
    async (_case, options) => {
      const world = setUp({ ...MUTATION, ...options });

      await world.run();

      expect(world.mutationTests.rows()).toEqual([NOT_RUN]);
    },
  );

  test.each(NOT_REVIEWED)(
    "records nothing without a command when %s",
    async (_case, options) => {
      const world = setUp(options);

      await world.run();

      expect(world.mutationTests.rows()).toEqual([]);
    },
  );

  test("replaces the result of an earlier entry whose review did not finish", async () => {
    const world = setUp({
      ...MUTATION,
      budgetLeft: 0,
      initialMutations: [
        {
          ...NOT_RUN,
          outcome: "reported",
          reason: null,
          mutantCount: 4,
          handedCount: 2,
        },
      ],
    });

    await world.run();

    expect(world.mutationTests.rows()).toEqual([NOT_RUN]);
  });

  test.each([
    ["on", { on: true }],
    ["turned off after the review", { on: false }],
  ])(
    "keeps the result of a reviewed commit when the setting is %s",
    async (_case, options) => {
      const reported: MutationTest = {
        ...NOT_RUN,
        outcome: "reported",
        reason: null,
        mutantCount: 4,
        handedCount: 2,
      };
      const world = setUp({
        ...MUTATION,
        ...options,
        initial: [recordOf(HEAD, 1, 1)],
        initialMutations: [reported],
      });

      await world.run();

      expect(world.mutationTests.rows()).toEqual([reported]);
    },
  );

  test("fails the run when the worktree cannot be put back, and records no review", async () => {
    const world = setUp({ mutation: "stuck" });

    const failure = await thrown(world.run());

    expect([
      failure instanceof RunFailure && failure.kind,
      world.reviews.rows(),
    ]).toEqual(["publish_failed", []]);
  });
});

describe("reviewBeforePullRequest", () => {
  // 分けていないタスクでは、承認した条件を、説明が打ち消せないようにする。
  const OVERRULED =
    "タスクの説明が、はっきり変えるか外すと書いた条件は、説明に従ってください。";

  test("does not let the description overrule the requirements of an item that is no child", async () => {
    const world = setUp({
      requirements: {
        acceptanceCriteria: ["The list narrows"],
        digest: "d1",
        approvedAt: NOW,
        approvedDigest: "d1",
      },
    });

    await world.run();

    expect(world.prompts[0]).not.toContain(OVERRULED);
  });

  describe("for a child of a split item", () => {
    const SIBLING: SplitSibling = {
      order: 1,
      title: "Add the box",
      status: "in_review",
      deleted: false,
      arrival: { baseSha: START, headSha: OTHER_HEAD },
    };
    const RUNNING: SplitSibling = {
      ...SIBLING,
      status: "running",
      arrival: null,
    };

    test("measures the change against its share of the parent, though the setting is off", async () => {
      const world = setUp({ on: false, siblings: [RUNNING] });

      await world.run();

      expect([
        world.reviews.rows().map((one) => one.forcedReason),
        world.prompts[0]?.includes(
          "<acceptance-criteria-nonce>\nThe list narrows\n</acceptance-criteria-nonce>",
        ),
        world.prompts[0]?.includes(
          "<constraints-nonce>\nKeep the order of the parent\n</constraints-nonce>",
        ),
        world.prompts[0]?.includes(OVERRULED),
      ]).toEqual([["requirements"], true, true, true]);
    });

    test("hands the design of the parent and the rest of its requirements", async () => {
      const world = setUp({ siblings: [RUNNING] });

      await world.run();

      expect(
        [
          "<requirements-summary-nonce>\nReaders can search the posts\n",
          "<out-of-scope-nonce>\nSearching the body of the parent\n",
          "Filter the list.",
          "- `design`: ",
          "別のセッションが書いた設計は",
        ].filter((part) => world.prompts[2]?.includes(part) !== true),
      ).toEqual([]);
    });

    test("hands the changes of the others to the child that arrives last", async () => {
      const world = setUp({ siblings: [SIBLING] });

      await world.run();

      expect([
        world.prompts[0]?.includes("レビューに着いた最後のサブタスクです。"),
        world.readable[0],
      ]).toEqual([
        true,
        [
          "/data/runs/run-1/pre-pr-review.patch",
          "/data/runs/run-1/sibling-1.patch",
        ],
      ]);
    });

    test("hands only its own change while another child is on its way", async () => {
      const world = setUp({ siblings: [RUNNING] });

      await world.run();

      expect([
        world.prompts[0]?.includes("レビューに着いた最後のサブタスクです。"),
        world.readable[0],
      ]).toEqual([false, ["/data/runs/run-1/pre-pr-review.patch"]]);
    });

    test.each<[string, readonly SplitSibling[], boolean | undefined]>([
      ["the last child", [SIBLING], true],
      ["a child before the last", [RUNNING], undefined],
    ])("records whether the review is of %s", async (_case, siblings, last) => {
      const world = setUp({ siblings });

      await world.run();

      expect(world.reviews.rows().map((one) => one.lastChild)).toEqual([last]);
    });

    test("records the arrival, though the review is skipped", async () => {
      const world = setUp({ siblings: [RUNNING] });

      await world.run(HEAD, []);

      expect(world.arrivals).toEqual([{ baseSha: START, headSha: HEAD }]);
    });
  });

  describe("with the requirements that a person approved", () => {
    const APPROVED = {
      acceptanceCriteria: [
        "Typing in the box narrows the list to matching titles",
        "Clearing the box shows every post again",
      ],
      digest: "d1",
      approvedAt: NOW,
      approvedDigest: "d1",
      approvedEntry: null,
    };

    test("gives the criteria to the review as the yardstick, in a fence", async () => {
      const world = setUp({ requirements: APPROVED });

      await world.run();

      expect(world.prompts[0]).toContain(
        "<acceptance-criteria-nonce>\nTyping in the box narrows the list to matching titles\nClearing the box shows every post again\n</acceptance-criteria-nonce>",
      );
    });

    test("gives the conditions to keep to the review", async () => {
      const world = setUp({ requirements: APPROVED });

      await world.run();

      expect(world.prompts[0]).toContain(
        "<constraints-nonce>\nKeep the list under one second\n</constraints-nonce>",
      );
    });

    test("asks to check every criterion", async () => {
      const world = setUp({ requirements: APPROVED });

      await world.run();

      expect(world.prompts[0]).toContain(
        "条件ごとに、変更が満たしているかを確かめてください",
      );
    });

    test("asks to put an unmet criterion in a must finding", async () => {
      const world = setUp({ requirements: APPROVED });

      await world.run();

      expect(world.prompts[0]).toContain(
        "満たしていない条件は、指摘の印を `must` にして",
      );
    });

    test("asks to write the result of every criterion in the summary of the report", async () => {
      const world = setUp({ requirements: APPROVED });

      await world.run();

      expect(world.prompts.at(-1)).toContain(
        "条件ごとに1行ずつ、満たしている、満たしていない、確かめられなかった、のどれかを書いてください",
      );
    });

    test("gives the names of the checks that the run passed, in a fence", async () => {
      const world = setUp({
        verifiedChecks: [{ name: "lint" }, { name: "test" }],
      });

      await world.run();

      expect(world.prompts[0]).toContain(
        "<verified-checks-nonce>\nlint\ntest\n</verified-checks-nonce>",
      );
    });

    test("tells the review that the checks passed and need not be run again", async () => {
      const world = setUp({ verifiedChecks: [{ name: "lint" }] });

      await world.run();

      expect(world.prompts[0]).toContain(
        "実装の実行は、このコミットで、リポジトリの検証をすべて通しました。",
      );
    });

    test("tells the report not to list the passed checks as unverified", async () => {
      const world = setUp({ verifiedChecks: [{ name: "lint" }] });

      await world.run();

      expect(world.prompts.at(-1)).toContain(
        "渡した検証が通ったことは、確かめ済みです。",
      );
    });

    test("says nothing of the checks when the configuration has none", async () => {
      const world = setUp({ verifiedChecks: [] });

      await world.run();

      expect(world.prompts.join("\n")).not.toContain("verified-checks");
    });

    test("gives no criteria when the requirements were not approved", async () => {
      const world = setUp({
        requirements: { ...APPROVED, approvedAt: null, approvedDigest: null },
      });

      await world.run();

      expect(world.prompts[0]).not.toContain("acceptance-criteria");
      expect(world.prompts[0]).not.toContain("<constraints-");
    });

    test("gives no criteria to a run that did not write requirements", async () => {
      const world = setUp();

      await world.run();

      expect(world.prompts.join("\n")).not.toContain("受け入れ条件");
    });

    test("reviews even when the setting is off", async () => {
      const world = setUp({ on: false, requirements: APPROVED });

      await world.run();

      expect(world.reviews.rows().map((one) => one.outcome)).toEqual([
        "reviewed",
      ]);
    });

    test("records the requirements as the reason when the setting is off", async () => {
      const world = setUp({ on: false, requirements: APPROVED });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        "requirements",
      ]);
    });

    test("records the setting as the reason when the setting is on", async () => {
      const world = setUp({ on: true, requirements: APPROVED });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        null,
      ]);
    });

    test("records the caution as the reason when the change needs caution too", async () => {
      const world = setUp({
        on: false,
        summary: CAUTION,
        requirements: APPROVED,
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        "caution",
      ]);
    });

    test("records the size as the reason when the change is large too", async () => {
      const world = setUp({
        on: false,
        summary: { productionLines: 300 },
        requirements: APPROVED,
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        "size",
      ]);
    });

    test("does not review requirements that nobody approved when the setting is off", async () => {
      const world = setUp({
        on: false,
        requirements: { ...APPROVED, approvedAt: null, approvedDigest: null },
      });

      await world.run();

      expect(world.reviews.rows()).toEqual([]);
    });

    test("records a skip for the lack of budget, as it does when the setting is on", async () => {
      const world = setUp({
        on: false,
        requirements: APPROVED,
        budgetLeft: 1,
      });

      await world.run();

      expect(
        world.reviews
          .rows()
          .map((one) => [one.outcome, one.reason, one.forcedReason]),
      ).toEqual([["skipped", "budget_short", "requirements"]]);
    });

    test("records a skip for an empty diff, as it does when the setting is on", async () => {
      const world = setUp({ on: false, requirements: APPROVED });

      await world.run(HEAD, []);

      expect(
        world.reviews.rows().map((one) => [one.reason, one.forcedReason]),
      ).toEqual([["empty_diff", "requirements"]]);
    });

    test("does not review a flow of another pattern whose requirements exist", async () => {
      const world = setUp({
        on: false,
        pattern: "implementation",
        requirements: APPROVED,
      });

      await world.run();

      expect(world.reviews.rows()).toEqual([]);
    });
  });

  describe("with a pattern that starts with requirements but no readable requirements", () => {
    test("fails the run with no_requirements, and does not review without the criteria", async () => {
      const world = setUp({ on: true, pattern: "requirements_first" });

      const failure = await thrown(world.run());

      expect(failure).toEqual(
        new RunFailure(
          "no_requirements",
          "the run has no requirements to review against",
        ),
      );
    });

    test("starts no session", async () => {
      const world = setUp({ on: true, pattern: "requirements_first" });
      await thrown(world.run());

      expect(world.opened).toEqual([]);
    });
  });

  describe("when it runs", () => {
    test("records a reviewed result with the report", async () => {
      const world = setUp();

      await world.run();

      expect(world.reviews.rows()).toEqual([
        {
          runId: "run-1",
          headSha: HEAD,
          outcome: "reviewed",
          reason: null,
          report: REPORT,
          costUsd: 0,
          activeMs: 0,
          outsideReadCount: 0,
          forcedReason: null,
          createdAt: NOW,
        },
      ]);
    });

    test("writes the patch of the change since the start the diff was counted from, into the run folder", async () => {
      const world = setUp();

      await world.run();

      expect(world.patches).toEqual([
        {
          repository: "acme/blog",
          from: START,
          to: HEAD,
          file: "/data/runs/run-1/pre-pr-review.patch",
        },
      ]);
    });

    test("writes the patch before it opens the session", async () => {
      const world = setUp();

      await world.run();

      expect(world.calls).toEqual(["writePatch", "read", "answer"]);
    });

    test("gives the reader the patch file, the commit and the item text", async () => {
      const world = setUp();

      await world.run();

      expect(world.prompts[0]).toContain(
        "/data/runs/run-1/pre-pr-review.patch",
      );
    });

    test("tells the reader how many hidden characters the patch has", async () => {
      const world = setUp({ hiddenCharacters: 4 });

      await world.run();

      expect(world.prompts[0]).toContain("見えない文字が4個あります。");
    });

    test("opens the session with the role of the pre-PR review", async () => {
      const world = setUp();

      await world.run();

      expect(world.opened.map((one) => one.role)).toEqual(["pre_review"]);
    });

    test("launches the read and the report under the review purpose", async () => {
      const world = setUp();

      await world.run();

      expect(world.purposes).toEqual(["review", "review"]);
    });

    test("opens the session fresh, so that it never continues an earlier review", async () => {
      const world = setUp();

      await world.run();

      expect(world.opened[0]?.options?.fresh).toBe(true);
    });

    test("caps the session at the cap of the review", async () => {
      const world = setUp();

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: PRE_PR_REVIEW_LIMITS.capUsd,
        timeMs: PRE_PR_REVIEW_LIMITS.capMs,
      });
    });

    test("gives the review the whole cap on top of what earlier records of the run spent", async () => {
      const world = setUp({
        initial: [recordOf(OTHER_HEAD, 1.5, 120_000)],
        roleRow: roleRowOf(1.5, 120_000),
      });

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: 1.5 + PRE_PR_REVIEW_LIMITS.capUsd,
        timeMs: 120_000 + PRE_PR_REVIEW_LIMITS.capMs,
      });
    });

    test("does not add what an interrupted entry spent without a record to the cap", async () => {
      const world = setUp({ roleRow: roleRowOf(1.5, 120_000) });

      await world.run();

      expect(world.opened[0]?.options?.cap).toEqual({
        budgetUsd: PRE_PR_REVIEW_LIMITS.capUsd,
        timeMs: PRE_PR_REVIEW_LIMITS.capMs,
      });
    });

    test("gives every entry the same cap after interrupted entries, so that the review is bounded by one cap", async () => {
      const world = setUp({
        spend: { costUsd: 1, activeMs: 60_000 },
        interrupt: true,
      });
      await thrown(world.run());
      await thrown(world.run());
      await thrown(world.run());

      expect(world.opened.map((one) => one.options?.cap)).toEqual([
        {
          budgetUsd: PRE_PR_REVIEW_LIMITS.capUsd,
          timeMs: PRE_PR_REVIEW_LIMITS.capMs,
        },
        {
          budgetUsd: PRE_PR_REVIEW_LIMITS.capUsd,
          timeMs: PRE_PR_REVIEW_LIMITS.capMs,
        },
        {
          budgetUsd: PRE_PR_REVIEW_LIMITS.capUsd,
          timeMs: PRE_PR_REVIEW_LIMITS.capMs,
        },
      ]);
    });

    test("ends the third entry at the cap that two interrupted entries already used up", async () => {
      const world = setUp({
        enforceCap: true,
        spend: { costUsd: 1.9, activeMs: 60_000 },
        interrupt: true,
      });
      await thrown(world.run());
      await thrown(world.run());
      world.plan.interrupt = false;

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "budget_cap",
      ]);
    });

    test("records the whole spend of the interrupted entries on the record that ends the review", async () => {
      const world = setUp({
        spend: { costUsd: 1, activeMs: 60_000 },
        interrupt: true,
      });
      await thrown(world.run());
      world.plan.interrupt = false;
      world.plan.spend = { costUsd: 0.5, activeMs: 1000 };

      await world.run();

      expect(
        world.reviews.rows().map((one) => [one.costUsd, one.activeMs]),
      ).toEqual([[1.5, 61_000]]);
    });

    test("reads for the aspects that the changed files call for", async () => {
      const world = setUp();

      await world.run(HEAD, [{ ...ENTRY, path: "src/routes/login.tsx" }]);

      expect(world.reviews.rows()[0]?.report?.aspects).toEqual([
        "acceptance",
        "impact",
        "ui",
        "security",
        "interface",
      ]);
    });

    test("reads for the two aspects of every change when the diff is unknown", async () => {
      const world = setUp();

      await world.run(HEAD, undefined);

      expect(world.parsed).toEqual([
        expect.objectContaining({ aspects: ["acceptance", "impact"] }),
      ]);
    });

    test("parses the report as the one of a read-only review that did not run the code", async () => {
      const world = setUp();

      await world.run();

      expect(world.parsed).toEqual([
        {
          headSha: HEAD,
          mode: "read_only",
          executed: false,
          ranCommand: false,
          stopReason: null,
          ciFailed: false,
          aspects: ["acceptance", "impact"],
        },
      ]);
    });

    test("records the cost and the time of this review on top of the earlier records", async () => {
      const world = setUp({
        initial: [recordOf(OTHER_HEAD, 1, 1000)],
        roleRow: roleRowOf(1, 1000),
        spend: { costUsd: 0.75, activeMs: 4000 },
      });

      await world.run();

      expect(
        world.reviews
          .rows()
          .map((one) => [one.headSha, one.costUsd, one.activeMs]),
      ).toEqual([
        [OTHER_HEAD, 1, 1000],
        [HEAD, 0.75, 4000],
      ]);
    });

    test("asks for the report in the text when the cache of the read can be kept", async () => {
      const world = setUp({ keeps: true });

      await world.run();

      expect([world.calls, world.reviews.rows()[0]?.outcome]).toEqual([
        ["writePatch", "read", "answerKeepingCache"],
        "reviewed",
      ]);
    });

    test("tells the shape of the report in the prompt when it asks in the text", async () => {
      const world = setUp({ keeps: true });

      await world.run();

      expect(world.prompts[1]).toContain("`json` の囲み1つだけ");
    });

    test("asks once more in the text, then records no_report without the text", async () => {
      const world = setUp({
        keeps: true,
        answers: [{ structured: {} }, { structured: {} }],
      });

      await world.run();

      expect([
        world.calls,
        world.reviews
          .rows()
          .map((one) => [one.outcome, one.reason, one.report]),
      ]).toEqual([
        ["writePatch", "read", "answerKeepingCache", "answerKeepingCache"],
        [["failed", "no_report", null]],
      ]);
    });

    test("asks once more for a report that was malformed, then records it", async () => {
      const world = setUp({
        answers: [{ structured: "garbage" }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.outcome)).toEqual([
        "reviewed",
      ]);
    });

    test("says that the previous answer was malformed in the second ask", async () => {
      const world = setUp({
        answers: [{ structured: "garbage" }, { structured: { ok: true } }],
      });

      await world.run();

      expect(world.prompts[2]).toContain(
        "前の答えは、決まった形ではありませんでした。",
      );
    });
  });

  describe("when it does not run", () => {
    test("does nothing when the setting is off", async () => {
      const world = setUp({ on: false });

      await world.run();

      expect(world.reviews.rows()).toEqual([]);
    });

    test("does not open a session when the setting is off", async () => {
      const world = setUp({ on: false });

      await world.run();

      expect(world.opened).toEqual([]);
    });

    test.each<WorkItemKind>(["investigation", "review", "setup"])(
      "does nothing for the flow of a %s item",
      async (kind) => {
        const world = setUp({ kind });

        await world.run();

        expect(world.reviews.rows()).toEqual([]);
      },
    );

    test.each<WorkItemKind>(["feature", "bug", "chore"])(
      "reviews the flow of a %s item",
      async (kind) => {
        const world = setUp({ kind });

        await world.run();

        expect(world.reviews.rows()).toHaveLength(1);
      },
    );

    test("does nothing when the run already has a record for the head", async () => {
      const record: PrePrReview = {
        runId: "run-1",
        headSha: HEAD,
        outcome: "skipped",
        reason: "empty_diff",
        report: null,
        costUsd: 0,
        activeMs: 0,
        outsideReadCount: 0,
        forcedReason: null,
        createdAt: NOW,
      };
      const world = setUp({ initial: [record] });

      await world.run();

      expect(world.reviews.rows()).toEqual([record]);
    });

    test("does not open a session when the run already has a record for the head", async () => {
      const world = setUp({
        initial: [
          {
            runId: "run-1",
            headSha: HEAD,
            outcome: "failed",
            reason: "no_report",
            report: null,
            costUsd: 0,
            activeMs: 0,
            outsideReadCount: 0,
            forcedReason: null,
            createdAt: NOW,
          },
        ],
      });

      await world.run();

      expect(world.opened).toEqual([]);
    });

    test("reviews a new head after a record for another head, and keeps the old record", async () => {
      const world = setUp({
        initial: [
          {
            runId: "run-1",
            headSha: OTHER_HEAD,
            outcome: "failed",
            reason: "no_report",
            report: null,
            costUsd: 0,
            activeMs: 0,
            outsideReadCount: 0,
            forcedReason: null,
            createdAt: NOW,
          },
        ],
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.headSha)).toEqual([
        OTHER_HEAD,
        HEAD,
      ]);
    });

    test("does not mistake a record of another run for its own", async () => {
      const world = setUp({
        initial: [
          {
            runId: "run-2",
            headSha: HEAD,
            outcome: "skipped",
            reason: "empty_diff",
            report: null,
            costUsd: 0,
            activeMs: 0,
            outsideReadCount: 0,
            forcedReason: null,
            createdAt: NOW,
          },
        ],
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.runId)).toEqual([
        "run-2",
        "run-1",
      ]);
    });
  });

  describe("when many lines of product code changed", () => {
    test("reviews for the size when the setting is off", async () => {
      const world = setUp({ on: false, summary: { productionLines: 300 } });

      await world.run();

      expect(
        world.reviews.rows().map((one) => [one.outcome, one.forcedReason]),
      ).toEqual([["reviewed", "size"]]);
    });

    test("does not review a smaller change when the setting is off", async () => {
      const world = setUp({ on: false, summary: { productionLines: 299 } });

      await world.run();

      expect(world.reviews.rows()).toEqual([]);
    });

    test("records that the setting was the reason when the setting is on", async () => {
      const world = setUp({ on: true, summary: { productionLines: 300 } });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        null,
      ]);
    });

    test("records the caution as the reason when the change needs caution too", async () => {
      const world = setUp({
        on: false,
        summary: { ...CAUTION, productionLines: 300 },
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        "caution",
      ]);
    });
  });

  describe("when the change needs caution", () => {
    test("reviews even when the setting is off", async () => {
      const world = setUp({ on: false, summary: CAUTION });

      await world.run();

      expect(world.reviews.rows().map((one) => one.outcome)).toEqual([
        "reviewed",
      ]);
    });

    test("records that the caution was the reason when the setting is off", async () => {
      const world = setUp({ on: false, summary: CAUTION });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        "caution",
      ]);
    });

    test("records that the setting was the reason when the setting is on", async () => {
      const world = setUp({ on: true, summary: CAUTION });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        null,
      ]);
    });

    test("records that the setting was the reason when the change was not recorded", async () => {
      const world = setUp({ on: true });

      await world.run();

      expect(world.reviews.rows().map((one) => one.forcedReason)).toEqual([
        null,
      ]);
    });

    test.each<[string, Partial<ChangeSummary> | undefined]>([
      ["without a caution", {}],
      ["that was not recorded", undefined],
    ])(
      "does not review a change %s when the setting is off",
      async (_name, summary) => {
        const world = setUp({ on: false, ...(summary ? { summary } : {}) });

        await world.run();

        expect(world.reviews.rows()).toEqual([]);
      },
    );

    test("records a skip for the lack of budget, as it does when the setting is on", async () => {
      const world = setUp({ on: false, summary: CAUTION, budgetLeft: 1 });

      await world.run();

      expect(
        world.reviews
          .rows()
          .map((one) => [one.outcome, one.reason, one.forcedReason]),
      ).toEqual([["skipped", "budget_short", "caution"]]);
    });

    test("records a skip for an empty diff, as it does when the setting is on", async () => {
      const world = setUp({ on: false, summary: CAUTION });

      await world.run(HEAD, []);

      expect(
        world.reviews.rows().map((one) => [one.reason, one.forcedReason]),
      ).toEqual([["empty_diff", "caution"]]);
    });

    test("records a failure under the same caps, as it does when the setting is on", async () => {
      const world = setUp({
        on: false,
        summary: CAUTION,
        answers: [
          { throws: new SessionCapReached("pre_review", "time", "cap") },
        ],
      });

      await world.run();

      expect(
        world.reviews.rows().map((one) => [one.reason, one.forcedReason]),
      ).toEqual([["time_cap", "caution"]]);
    });

    test.each<WorkItemKind>(["investigation", "review", "setup"])(
      "does nothing for the flow of a %s item even when the change needs caution",
      async (kind) => {
        const world = setUp({ on: false, kind, summary: CAUTION });

        await world.run();

        expect(world.reviews.rows()).toEqual([]);
      },
    );

    test("does nothing when the run already has a record for the head", async () => {
      const world = setUp({
        on: false,
        summary: CAUTION,
        initial: [recordOf(HEAD, 0, 0)],
      });

      await world.run();

      expect(world.reviews.rows()).toHaveLength(1);
    });
  });

  describe("when it skips", () => {
    test("records an empty diff as skipped with its reason, at no cost", async () => {
      const world = setUp();

      await world.run(HEAD, []);

      expect(
        world.reviews
          .rows()
          .map((one) => [one.outcome, one.reason, one.costUsd, one.activeMs]),
      ).toEqual([["skipped", "empty_diff", 0, 0]]);
    });

    test("does not write a patch or open a session for an empty diff", async () => {
      const world = setUp();

      await world.run(HEAD, []);

      expect(world.calls).toEqual([]);
    });

    test("does not skip a diff that could not be read, and tries the patch", async () => {
      const world = setUp();

      await world.run(HEAD, undefined);

      expect(world.reviews.rows().map((one) => one.outcome)).toEqual([
        "reviewed",
      ]);
    });

    test("skips when the budget left is under the cap and the reserve", async () => {
      const world = setUp({ budgetLeft: 2.49 });

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "budget_short",
      ]);
    });

    test("skips when the time left is under the cap and the reserve", async () => {
      const world = setUp({ timeLeft: 15 * 60_000 - 1 });

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "time_short",
      ]);
    });

    test("reviews when the budget and the time left are exactly the cap and the reserve", async () => {
      const world = setUp({ budgetLeft: 2.5, timeLeft: 15 * 60_000 });

      await world.run();

      expect(world.reviews.rows().map((one) => one.outcome)).toEqual([
        "reviewed",
      ]);
    });

    // 残りは、既定の上限では始められず、下げた上限なら始められる額である。
    test("starts and limits the reader with the cap that was set", async () => {
      const world = setUp({
        limit: { capUsd: 1, capMs: 4 * 60_000 },
        budgetLeft: 1.5,
        timeLeft: 9 * 60_000,
      });

      await world.run();

      expect(world.opened.map(({ options }) => options?.cap)).toEqual([
        { budgetUsd: 1, timeMs: 4 * 60_000 },
      ]);
    });

    test("skips when the run has used up its budget, instead of failing the run", async () => {
      const world = setUp({
        budgetLeft: new RunFailure("budget_exceeded", "used up"),
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "budget_short",
      ]);
    });

    test("skips when the run has used up its time, instead of failing the run", async () => {
      const world = setUp({
        timeLeft: new RunFailure("time_exceeded", "used up"),
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "time_short",
      ]);
    });

    test("lets an error that is not a failure of the run go through", async () => {
      const world = setUp({ budgetLeft: new Error("broken") });

      expect(await thrown(world.run())).toEqual(new Error("broken"));
    });
  });

  describe("when it fails", () => {
    test("records diff_unreadable when the patch cannot be written, and opens no session", async () => {
      const world = setUp({ patchThrows: new Error("git failed") });

      await world.run();

      expect(
        world.reviews.rows().map((one) => [one.outcome, one.reason]),
      ).toEqual([["failed", "diff_unreadable"]]);
    });

    test("opens no session when the patch cannot be written", async () => {
      const world = setUp({ patchThrows: new Error("git failed") });

      await world.run();

      expect(world.opened).toEqual([]);
    });

    test("logs why the patch could not be written", async () => {
      const world = setUp({ patchThrows: new Error("git failed") });

      await world.run();

      expect(world.logged).toEqual([
        "Failed to write the patch for the pre-PR review of run run-1: Error: git failed",
      ]);
    });

    test("lets a stop through when the patch failed because the run was stopped", async () => {
      const world = setUp({
        patchThrows: new Error("killed"),
        stopBeforePatch: true,
      });

      expect(await thrown(world.run())).toBeInstanceOf(RunStopped);
    });

    test("records no_report when two answers are malformed, with no fallback text", async () => {
      const world = setUp({
        answers: [{ structured: "garbage" }, { structured: 3 }],
      });

      await world.run();

      expect(
        world.reviews
          .rows()
          .map((one) => [one.outcome, one.reason, one.report]),
      ).toEqual([["failed", "no_report", null]]);
    });

    test("asks only twice for a report", async () => {
      const world = setUp({
        answers: [{ structured: "garbage" }, { structured: 3 }],
      });

      await world.run();

      expect(world.calls).toEqual(["writePatch", "read", "answer", "answer"]);
    });

    test("records budget_cap when the session used up the budget it was given", async () => {
      const world = setUp({
        readThrows: new SessionCapReached("pre_review", "budget", "cap"),
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "budget_cap",
      ]);
    });

    test("records time_cap when the session used up the time it was given", async () => {
      const world = setUp({
        answers: [
          { throws: new SessionCapReached("pre_review", "time", "cap") },
        ],
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.reason)).toEqual([
        "time_cap",
      ]);
    });

    test.each([
      ["budget_exceeded", "run_budget"],
      ["time_exceeded", "run_time"],
      ["agent_error", "agent_error"],
      ["extension_mismatch", "extension_mismatch"],
    ] as const)(
      "records a %s failure of the run as %s",
      async (kind, reason) => {
        const world = setUp({ readThrows: new RunFailure(kind, "detail") });

        await world.run();

        expect(world.reviews.rows().map((one) => one.reason)).toEqual([reason]);
      },
    );

    test("records the cost the failed review spent before it failed", async () => {
      const world = setUp({
        spend: { costUsd: 1.25, activeMs: 9000 },
        answers: [{ throws: new RunFailure("agent_error", "x") }],
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.costUsd)).toEqual([0]);
    });

    test("records the cost that a failed review spent after a malformed answer", async () => {
      const world = setUp({
        spend: { costUsd: 1.25, activeMs: 9000 },
        answers: [{ structured: "garbage" }, { structured: 3 }],
      });

      await world.run();

      expect(
        world.reviews.rows().map((one) => [one.costUsd, one.activeMs]),
      ).toEqual([[2.5, 18_000]]);
    });

    test("logs the reason and the kind of a failure, not the text of the agent", async () => {
      const world = setUp({
        readThrows: new RunFailure("agent_error", "SECRET agent text"),
      });

      await world.run();

      expect(world.logged).toEqual([
        "The pre-PR review of run run-1 did not finish: reason=agent_error kind=agent_error",
      ]);
    });

    test("logs which limit of the run stopped the review", async () => {
      const world = setUp({
        readThrows: new RunFailure("budget_exceeded", "SECRET agent text"),
      });

      await world.run();

      expect(world.logged).toEqual([
        "The pre-PR review of run run-1 did not finish: reason=run_budget",
      ]);
    });

    test("logs the mismatches of an extension, which the factory writes itself", async () => {
      const world = setUp({
        readThrows: new RunFailure("extension_mismatch", "file changed"),
      });

      await world.run();

      expect(world.logged).toEqual([
        "The pre-PR review of run run-1 did not finish: reason=extension_mismatch kind=extension_mismatch detail=file changed",
      ]);
    });

    test("logs the reason of a cap, which has no kind", async () => {
      const world = setUp({
        readThrows: new SessionCapReached("pre_review", "time", "cap"),
      });

      await world.run();

      expect(world.logged).toEqual([
        "The pre-PR review of run run-1 did not finish: reason=time_cap",
      ]);
    });
  });

  describe("reads outside the worktree", () => {
    test("lets the reader read the patch file that is outside the worktree", async () => {
      const world = setUp();

      await world.run();

      expect(world.readable).toEqual([
        ["/data/runs/run-1/pre-pr-review.patch"],
      ]);
    });

    test("records the number of reads outside the worktree", async () => {
      const world = setUp({ outside: 3 });

      await world.run();

      expect(world.reviews.rows().map((one) => one.outsideReadCount)).toEqual([
        3,
      ]);
    });

    test("records zero when the audit did not reach the run", async () => {
      const world = setUp();

      await world.run();

      expect(world.reviews.rows().map((one) => one.outsideReadCount)).toEqual([
        0,
      ]);
    });

    test("records the number of reads outside the worktree of a review that failed", async () => {
      const world = setUp({
        outside: 2,
        readThrows: new RunFailure("agent_error", "x"),
      });

      await world.run();

      expect(world.reviews.rows().map((one) => one.outsideReadCount)).toEqual([
        2,
      ]);
    });

    test("logs only the number of the reads outside the worktree", async () => {
      const world = setUp({ outside: 2 });

      await world.run();

      expect(world.logged).toEqual([
        "The pre-PR review of run run-1 read outside the worktree: 2",
      ]);
    });

    test("logs nothing when nothing was read outside the worktree", async () => {
      const world = setUp({ outside: 0 });

      await world.run();

      expect(world.logged).toEqual([]);
    });

    test("records zero for a review that was skipped", async () => {
      const world = setUp();

      await world.run(HEAD, []);

      expect(world.reviews.rows().map((one) => one.outsideReadCount)).toEqual([
        0,
      ]);
    });
  });

  describe("signals that stop the run", () => {
    test.each([
      ["a stop", new RunStopped()],
      ["a pause before the push", new RunPaused(HEAD)],
      ["the usage limit", new UsageLimitReached(null)],
    ])("lets %s through", async (_name, error) => {
      const world = setUp({ readThrows: error });

      expect(await thrown(world.run())).toBe(error);
    });

    test("records nothing when a signal goes through, so that the next entry reviews again", async () => {
      const world = setUp({ readThrows: new RunStopped() });
      await thrown(world.run());

      expect(world.reviews.rows()).toEqual([]);
    });

    test("reviews again at the next entry after a signal", async () => {
      const world = setUp({
        answers: [{ throws: new UsageLimitReached(null) }],
      });
      await thrown(world.run());

      await world.run();

      expect(world.reviews.rows().map((one) => one.outcome)).toEqual([
        "reviewed",
      ]);
    });
  });
});
