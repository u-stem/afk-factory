import { describe, expect, test } from "bun:test";

import type { LeakTextInput } from "@/server/application/ports/leak-scanner";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkLogSource } from "@/server/application/ports/work-log-reader";
import { createRunControl, RunStopped } from "@/server/application/run-control";
import {
  carriedClaimCheck,
  checkBodyClaims,
  forgetClaimCheck,
  saveClaimCheck,
  savedClaimCheck,
} from "@/server/application/run-work-item-claim-check";
import type { ClaimFile } from "@/server/application/run-work-item-claim-prompts";
import {
  RunFailure,
  type SecondarySessionOptions,
  SessionCapReached,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import {
  createFakeClaimChecks,
  createFakePrePrReviews,
  createFakeRunRequirements,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import type { Verified } from "@/server/application/run-work-item-verify";
import type { LaunchPurpose } from "@/server/domain/launch-purpose";
import type { LocalNames } from "@/server/domain/local-names";
import type { ClaimCheck, JudgedClaim } from "@/server/domain/pr-claim-check";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type { RunLaunch } from "@/server/domain/run-launch";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import type { StageLimit } from "@/server/domain/stage-cap";
import type { WorkLogLine } from "@/server/domain/work-log";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const HEAD = "a".repeat(40);

const VERIFIED: Verified = {
  fixCount: 0,
  checkMs: 0,
  commits: HEAD,
  head: HEAD,
  config: {
    checks: [{ name: "lint", run: "bunx oxlint --deny-warnings" }],
    protectedPaths: [],
  },
};

const SECTION = "## 確認したこと\n\n";

let calls = 0;

function ran(command: string, error?: boolean): readonly WorkLogLine[] {
  calls += 1;
  const id = `toolu_${calls}`;
  return [
    {
      kind: "tool_use",
      entryId: "0:0",
      at: null,
      id,
      name: "Bash",
      input: { command },
      parentId: null,
    },
    ...(error === undefined
      ? []
      : [
          {
            kind: "tool_result" as const,
            id,
            content: "out",
            error,
          },
        ]),
  ];
}

function log(...commands: string[]): WorkLogSource {
  return { lines: commands.flatMap((command) => ran(command)), headCut: false };
}

const EMPTY_LOG: WorkLogSource = { lines: [], headCut: false };

const LAUNCH: RunLaunch = {
  runId: "x",
  label: "implementing",
  claudeCodeVersion: null,
  initializedAt: NOW,
  telemetryKey: null,
  requestedModel: null,
  requestedEffort: null,
  model: null,
  usedModels: null,
  callTotals: null,
};

const COMPLETED = {
  kind: "completed",
  sessionId: "session-x",
  totalCostUsd: 0,
  resultText: "done",
  structuredOutput: "answer",
  durationMs: 0,
  rateLimit: null,
} as const;

const REPORT = {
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
} as const;

function reviewed(
  overrides: Partial<Extract<PrePrReview, { outcome: "reviewed" }>> = {},
): PrePrReview {
  return {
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
    ...overrides,
  };
}

type Setup = {
  /** 実行の ID ごとの、作業ログ。ない実行は、空のログ。 */
  readonly logs?: Readonly<Record<string, WorkLogSource | Error>>;
  /** 起動の記録を持つ実行の ID。 */
  readonly launched?: readonly string[];
  /** タスクの、今の実行のほかの実行。新しい順。 */
  readonly others?: readonly Partial<Run>[];
  /** 保存の失敗。 */
  readonly saveFails?: true;
  /** 設定の `setup` のコマンド。 */
  readonly setup?: readonly string[];
  /** 設定の `services` のコマンド。 */
  readonly services?: readonly string[];
  /** 今の実行が、作業のフォルダを借りる実行の ID。続きの実行にする。 */
  readonly continues?: string;
  /** 判定が答える主張。省くと、1つも挙げない。 */
  readonly judged?: readonly JudgedClaim[];
  /** 判定の起動が投げる例外。 */
  readonly judgeThrows?: unknown;
  /** true なら、判定の答えは、決まった形でない。 */
  readonly unreadableAnswer?: true;
  /** 理由の走査の結果。省くと、見つからない。 */
  readonly scan?: "found" | "failed";
  /** この Mac の名前。 */
  readonly local?: LocalNames;
  /** 受け入れ条件。省くと、要件がない。 */
  readonly criteria?: readonly string[];
  /** true なら、受け入れ条件を、人が承認していない。 */
  readonly unapproved?: true;
  /** PR 前のレビューの記録。 */
  readonly reviews?: readonly PrePrReview[];
  /** 実行の金額の残り(米ドル)。省くと、十分。 */
  readonly budgetLeft?: number;
  /** 判定の上限。省くと、既定。 */
  readonly limit?: StageLimit;
};

function setUp(options: Setup = {}) {
  const claimChecks = createFakeClaimChecks();
  const logged: string[] = [];
  // 文に添えて渡した値。例外なら、内部エラーに数えられる。
  const loggedValues: unknown[] = [];
  const reads: string[] = [];
  const prompts: string[] = [];
  const schemas: string[] = [];
  const purposes: LaunchPurpose[] = [];
  const opened: {
    readonly role: SecondarySessionRole;
    readonly options: SecondarySessionOptions | undefined;
  }[] = [];
  const scans: LeakTextInput[] = [];
  const control = createRunControl();
  const base = fakeContext(NOW);
  const others: readonly Run[] = (options.others ?? []).map((other) => ({
    ...base.run,
    ...other,
  }));
  const context = fakeContext(NOW, {
    run: { ...base.run, continuesRunId: options.continues ?? null },
    stop: control.begin("run-1"),
    usage: {
      ...base.usage,
      budgetLeft: () => options.budgetLeft ?? 100,
      timeLeft: () => 100 * 60_000,
    },
    stageLimits: {
      ...base.stageLimits,
      ...(options.limit === undefined ? {} : { claimCheck: options.limit }),
    },
    config: {
      services: options.services,
      setup: [...(options.setup ?? [])],
      checks: [],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    secondarySession: (role, sessionOptions) => {
      opened.push({ role, options: sessionOptions });
      return {
        work: () => {
          throw new Error("the claim check must not call work");
        },
        read: () => {
          throw new Error("the claim check must not call read");
        },
        answerKeepingCache: () => {
          throw new Error("the claim check must not call answerKeepingCache");
        },
        keepsCache: () => false,
        answer: async (prompt, schema, purpose) => {
          prompts.push(prompt);
          schemas.push(schema);
          purposes.push(purpose);
          if (options.judgeThrows !== undefined) throw options.judgeThrows;
          return {
            ...COMPLETED,
            structuredOutput: options.unreadableAnswer ? null : "answer",
          };
        },
      };
    },
    deps: {
      claimChecks: options.saveFails
        ? {
            ...claimChecks,
            save: () => {
              throw new Error("disk full");
            },
          }
        : claimChecks,
      claimJudge: {
        jsonSchema: "judge-schema",
        parse: (value) =>
          value === "answer" ? (options.judged ?? []) : undefined,
      },
      local: options.local ?? { folders: [], people: [], userName: "" },
      leaks: {
        scan: async () => ({ kind: "clean" }),
        scanText: async (input) => {
          scans.push(input);
          if (options.scan === "found") {
            return {
              kind: "found",
              findings: [
                { kind: "pr_text", rule: "x", field: "body", line: 1 },
              ],
            };
          }
          return options.scan === "failed"
            ? { kind: "failed", detail: "betterleaks is gone" }
            : { kind: "clean" };
        },
      },
      runs: {
        ...base.deps.runs,
        listByWorkItem: () => [
          { ...base.run, continuesRunId: options.continues ?? null },
          ...others,
        ],
      },
      launchRecords: {
        listByWorkItem: () =>
          new Map(
            (options.launched ?? []).map((id) => [
              id,
              [{ ...LAUNCH, runId: id }],
            ]),
          ),
      },
      workLog: {
        countSummaries: async () => 0,
        read: async (runId) => {
          reads.push(runId);
          const found = options.logs?.[runId] ?? EMPTY_LOG;
          if (found instanceof Error) throw found;
          return found;
        },
      },
      prePrReviews: createFakePrePrReviews(options.reviews),
      runRequirements: createFakeRunRequirements(
        options.criteria === undefined
          ? []
          : [
              {
                runId: "run-1",
                summary: "s",
                constraints: [],
                outOfScope: [],
                openQuestions: [],
                costUsd: 0,
                activeMs: 0,
                createdAt: NOW,
                acceptanceCriteria: [...options.criteria],
                digest: "d",
                approvedAt: options.unapproved ? null : NOW,
                approvedDigest: options.unapproved ? null : "d",
                approvedEntry: null,
              },
            ],
      ),
      logError: (message, error) => {
        logged.push(message);
        loggedValues.push(error);
      },
    },
  });
  return {
    context,
    claimChecks,
    logged,
    loggedValues,
    reads,
    prompts,
    schemas,
    purposes,
    opened,
    scans,
    control,
  };
}

function check(
  context: ReturnType<typeof setUp>["context"],
  body: string,
  options: {
    readonly standIn?: boolean;
    readonly files?: readonly ClaimFile[] | undefined;
  } = {},
): Promise<ClaimCheck> {
  return checkBodyClaims(context, {
    body,
    standIn: options.standIn ?? false,
    verified: VERIFIED,
    files: options.files,
  });
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

// 規則が挙げる主張。
function unbacked(quote: string) {
  return { quote, verdict: "unsupported", source: "rule" } as const;
}

describe("checkBodyClaims", () => {
  test("finds nothing to check when the body holds no command and the judge finds no claim", async () => {
    const { context } = setUp();

    expect(
      await check(context, "## 何を変えたか\n\n`bun dev` で試せます"),
    ).toEqual({ outcome: "complete", examined: 0, claims: [] });
  });

  test("checks nothing for an empty body", async () => {
    const { context } = setUp();

    expect(await check(context, "  \n")).toEqual({
      outcome: "commands_only",
      examined: 0,
      claims: [],
      reason: "empty_body",
    });
  });

  test("launches no judge for an empty body", async () => {
    const { context, opened, reads } = setUp();
    await check(context, "");

    expect([opened, reads]).toEqual([[], []]);
  });

  test("does not check a body that the factory put in place of the agent's", async () => {
    const { context, reads } = setUp();
    const result = await check(context, `${SECTION}\`bun run e2e\``, {
      standIn: true,
    });

    expect([result, reads]).toEqual([
      { outcome: "failed", examined: 1, reason: "stand_in" },
      [],
    ]);
  });

  test("launches no judge for a body that the factory put in place of the agent's", async () => {
    const { context, opened } = setUp();
    await check(context, "本文", { standIn: true });

    expect(opened).toEqual([]);
  });

  test("backs a command that the agent ran in this run", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun run e2e") } });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
      outcome: "complete",
      examined: 1,
      claims: [],
    });
  });

  test("reports a command that no record backs", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun test") } });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
      outcome: "complete",
      examined: 1,
      claims: [unbacked("bun run e2e")],
    });
  });

  test("reports only the command that no record backs", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun test") } });
    const result = await check(
      context,
      `${SECTION}- \`bun test\`\n- \`bun run e2e\``,
    );

    expect(result).toMatchObject({
      examined: 2,
      claims: [{ quote: "bun run e2e" }],
    });
  });

  test("backs a command by the name of a check", async () => {
    const { context } = setUp();

    expect(await check(context, `${SECTION}\`bun run lint\``)).toMatchObject({
      claims: [],
    });
  });

  test("backs a command by the command of a check", async () => {
    const { context } = setUp();

    expect(
      await check(context, `${SECTION}\`bunx oxlint --deny-warnings\``),
    ).toMatchObject({ claims: [] });
  });

  test("backs a command by a command of the setup", async () => {
    const { context } = setUp({ setup: ["bun install --frozen-lockfile"] });

    expect(
      await check(context, `${SECTION}\`bun install --frozen-lockfile\``),
    ).toMatchObject({ claims: [] });
  });

  test("backs a command by a command of the services", async () => {
    const { context } = setUp({ services: ["docker compose up -d --wait"] });

    expect(
      await check(context, `${SECTION}\`docker compose up -d --wait\``),
    ).toMatchObject({ claims: [] });
  });

  test("reads the log of an earlier run that shares the work tree", async () => {
    const { context } = setUp({
      continues: "run-0",
      logs: { "run-1": log("bun test"), "run-0": log("bun run e2e") },
      others: [{ id: "run-0" }],
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      claims: [],
    });
  });

  test("reads the log of the run that owns the work tree for a revision run", async () => {
    const { context } = setUp({
      logs: { "run-0": log("bun run e2e") },
      others: [{ id: "run-0" }, { id: "run-2", originRunId: "run-0" }],
    });
    const revision = {
      ...context,
      run: { ...context.run, originRunId: "run-0" },
    };

    expect(await check(revision, `${SECTION}\`bun run e2e\``)).toMatchObject({
      claims: [],
    });
  });

  test("does not read the log of a run that has another work tree", async () => {
    const { context, reads } = setUp({
      logs: { "run-7": log("bun run e2e") },
      others: [{ id: "run-7" }],
    });
    const result = await check(context, `${SECTION}\`bun run e2e\``);

    expect([result, reads]).toEqual([
      {
        outcome: "complete",
        examined: 1,
        claims: [unbacked("bun run e2e")],
      },
      ["run-1"],
    ]);
  });

  test("reads the log of this run even when the list of runs does not hold it", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun run e2e") } });
    const lonely = {
      ...context,
      deps: {
        ...context.deps,
        runs: { ...context.deps.runs, listByWorkItem: () => [] },
      },
    };

    expect(await check(lonely, `${SECTION}\`bun run e2e\``)).toMatchObject({
      claims: [],
    });
  });

  test("says that the commands were not checked when the head of a log was not read", async () => {
    const { context } = setUp({
      logs: { "run-1": { lines: ran("bun run e2e"), headCut: true } },
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
      outcome: "judge_only",
      examined: 1,
      claims: [],
      reason: "log_incomplete",
    });
  });

  test("reports nothing when the head of an earlier log was not read", async () => {
    const { context } = setUp({
      continues: "run-0",
      logs: {
        "run-1": log("bun test"),
        "run-0": { lines: [], headCut: true },
      },
      others: [{ id: "run-0" }],
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      outcome: "judge_only",
      reason: "log_incomplete",
    });
  });

  test("says that the commands were not checked when a run that started the agent has an empty log", async () => {
    const { context } = setUp({
      continues: "run-0",
      logs: { "run-1": log("bun test") },
      launched: ["run-0"],
      others: [{ id: "run-0" }],
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      outcome: "judge_only",
      reason: "log_incomplete",
    });
  });

  test("does not take the empty log of a run that never started the agent as incomplete", async () => {
    const { context } = setUp({
      continues: "run-0",
      logs: { "run-1": log("bun run e2e") },
      others: [{ id: "run-0" }],
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      outcome: "complete",
    });
  });

  test("takes a log without a record of a launch as it is when it has lines", async () => {
    const { context } = setUp({
      continues: "run-0",
      logs: { "run-0": log("bun run e2e") },
      others: [{ id: "run-0" }],
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      claims: [],
    });
  });

  describe("when something goes wrong with the commands", () => {
    test("does not throw and says that the commands were not checked when a log cannot be read", async () => {
      const { context } = setUp({ logs: { "run-1": new Error("EIO") } });

      expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
        outcome: "judge_only",
        examined: 1,
        claims: [],
        reason: "error",
      });
    });

    test("writes the failure to the log", async () => {
      const { context, logged } = setUp({
        logs: { "run-1": new Error("EIO") },
      });
      await check(context, `${SECTION}\`bun run e2e\``);

      expect(logged).toEqual([
        "Failed to read the work log of run run-1 to check the pull request body:",
      ]);
    });

    test("says that the commands were not checked when the check of the commands itself fails", async () => {
      const { context, logged } = setUp();
      const broken = {
        ...context,
        config: {
          get setup(): readonly string[] {
            throw new Error("boom");
          },
          checks: [],
          prTemplate: null,
          protectedPaths: [],
          workflowChanges: "hold" as const,
        },
      };

      expect([
        await check(broken, `${SECTION}\`bun run e2e\``),
        logged,
      ]).toEqual([
        { outcome: "judge_only", examined: 1, claims: [], reason: "error" },
        ["Failed to check the commands in the pull request body of run run-1:"],
      ]);
    });

    test("fails the check when the list of the runs cannot be read", async () => {
      const { context } = setUp();
      const broken = {
        ...context,
        deps: {
          ...context.deps,
          runs: {
            ...context.deps.runs,
            listByWorkItem: (): never => {
              throw new Error("db is locked");
            },
          },
        },
      };

      expect(await check(broken, `${SECTION}\`bun run e2e\``)).toEqual({
        outcome: "failed",
        examined: 1,
        reason: "agent_error",
      });
    });

    test("lets the stop signal through, at the start", async () => {
      const { context, control } = setUp({
        logs: { "run-1": log("bun test") },
      });
      control.stopAll();

      expect(
        await thrown(check(context, `${SECTION}\`bun run e2e\``)),
      ).toBeInstanceOf(RunStopped);
    });

    test("lets the stop signal through, while a log is read", async () => {
      const { context, control } = setUp();
      const stopping = {
        ...context,
        deps: {
          ...context.deps,
          workLog: {
            countSummaries: async () => 0,
            read: async (): Promise<WorkLogSource> => {
              control.stopAll();
              return EMPTY_LOG;
            },
          },
        },
      };

      expect(
        await thrown(check(stopping, `${SECTION}\`bun run e2e\``)),
      ).toBeInstanceOf(RunStopped);
    });

    test("does not save a result that it made", async () => {
      const { context, claimChecks } = setUp({
        logs: { "run-1": log("bun test") },
      });
      await check(context, `${SECTION}\`bun run e2e\``);

      expect(claimChecks.rows().size).toBe(0);
    });
  });

  test("returns every part of a joined command that no record backs, once each", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun test") } });

    expect(
      await check(
        context,
        `${SECTION}- \`bun test && bun run e2e\`\n- \`bun run e2e; bun run lint2\``,
      ),
    ).toMatchObject({
      examined: 2,
      claims: [{ quote: "bun run e2e" }, { quote: "bun run lint2" }],
    });
  });

  test("does not count a command that only the arguments of another command hold", async () => {
    const { context } = setUp({ logs: { "run-1": log("ls e2e") } });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      claims: [{ quote: "bun run e2e" }],
    });
  });

  test("reports at most 50 claims", async () => {
    const { context } = setUp();
    const lines = Array.from(
      { length: 50 },
      (_, n) => `- \`bun run a${n} && bun run b${n}\``,
    );

    const result = await check(context, `${SECTION}${lines.join("\n")}`);

    expect(result.outcome === "complete" ? result.claims.length : -1).toBe(50);
  });

  describe("the work on the logs", () => {
    test("says that the commands were not checked when the commands of the logs are more than the limit", async () => {
      const big = Array.from(
        { length: 150 },
        (_, n) => `bun x ${"a".repeat(9_000)}${n}`,
      );
      const { context } = setUp({ logs: { "run-1": log(...big) } });

      expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
        outcome: "judge_only",
        reason: "log_incomplete",
      });
    });

    test("counts a command that is repeated once", async () => {
      const same = Array.from(
        { length: 200 },
        () => `bun x ${"a".repeat(9_000)}`,
      );
      const { context } = setUp({ logs: { "run-1": log(...same) } });

      expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
        outcome: "complete",
      });
    });

    test("counts a command by its first 10,000 characters", async () => {
      const long = `bun test ${"a".repeat(100_000)}`;
      const { context } = setUp({
        logs: {
          "run-1": log(...Array.from({ length: 200 }, (_, n) => `${long}${n}`)),
        },
      });

      expect(await check(context, `${SECTION}\`bun test\``)).toMatchObject({
        outcome: "complete",
        claims: [],
      });
    });

    test("reads the logs one run at a time, the earliest first", async () => {
      const { context, reads } = setUp({
        continues: "run-0",
        others: [{ id: "run-0" }, { id: "run-2", originRunId: "run-0" }],
      });
      await check(context, `${SECTION}\`bun run e2e\``);

      expect(reads).toEqual(["run-2", "run-0", "run-1"]);
    });

    test("reads the logs when the body holds no command, for the judge", async () => {
      const { context, reads } = setUp();
      await check(context, "何も書いていない本文");

      expect(reads).toEqual(["run-1"]);
    });
  });

  describe("the judge", () => {
    const BODY = `${SECTION}全部のテストが通った。\n\n\`bun run e2e\` も流した。`;

    test("opens one session of the claim check role", async () => {
      const { context, opened } = setUp();
      await check(context, BODY);

      expect(opened.map((one) => one.role)).toEqual(["claim_check"]);
    });

    test("caps the role at 0.5 dollars and 3 minutes in total, without a reserve", async () => {
      const { context, opened } = setUp();
      await check(context, BODY);

      expect(opened[0]?.options?.cap).toEqual({
        budgetUsd: 0.5,
        timeMs: 180_000,
      });
    });

    test("keeps the default cap when the run has less left", async () => {
      const { context, opened } = setUp({ budgetLeft: 0.2 });
      await check(context, BODY);

      expect(opened[0]?.options?.cap?.budgetUsd).toBe(0.5);
    });

    test("keeps the reserve of the run when the cap was raised", async () => {
      const { context, opened } = setUp({
        budgetLeft: 1.5,
        limit: { capUsd: 3, capMs: 180_000 },
      });
      await check(context, BODY);

      expect(opened[0]?.options?.cap).toEqual({
        budgetUsd: 1,
        timeMs: 180_000,
        runBound: ["budget"],
      });
    });

    test("starts a new session each time", async () => {
      const { context, opened } = setUp();
      await check(context, BODY);

      expect(opened[0]?.options?.fresh).toBe(true);
    });

    test("asks once, as a review, in the shape of the answer", async () => {
      const { context, schemas, purposes } = setUp();
      await check(context, BODY);

      expect([schemas, purposes]).toEqual([["judge-schema"], ["review"]]);
    });

    test("gives the body to the judge", async () => {
      const { context, prompts } = setUp();
      await check(context, BODY);

      expect(prompts[0]).toContain("全部のテストが通った。");
    });

    test("gives the checks and the number of the fixes to the judge", async () => {
      const { context, prompts } = setUp();
      await check(context, BODY);

      expect(prompts[0]).toContain("lint: bunx oxlint --deny-warnings");
    });

    test("gives the changed files to the judge", async () => {
      const { context, prompts } = setUp();
      await check(context, BODY, {
        files: [{ status: "M", path: "src/a.ts", added: 3, deleted: 1 }],
      });

      expect(prompts[0]).toContain("M src/a.ts +3 -1");
    });

    test("tells the judge that the diff is not given", async () => {
      const { context, prompts } = setUp();
      await check(context, BODY, { files: undefined });

      expect(prompts[0]).toContain("差分は渡していません");
    });

    test("gives the acceptance criteria that a person approved", async () => {
      const { context, prompts } = setUp({ criteria: ["検索ができる"] });
      await check(context, BODY);

      expect(prompts[0]).toContain("検索ができる");
    });

    test("does not give the criteria that nobody approved", async () => {
      const { context, prompts } = setUp({
        criteria: ["検索ができる"],
        unapproved: true,
      });
      await check(context, BODY);

      expect(prompts[0]).not.toContain("検索ができる");
    });

    test("gives the summary and the must titles of the review before the pull request", async () => {
      const { context, prompts } = setUp({
        reviews: [
          reviewed({
            report: {
              ...REPORT,
              summary: "概要の文",
              findings: [
                {
                  path: null,
                  line: null,
                  label: "must",
                  depth: null,
                  aspect: null,
                  title: "題の文",
                  body: "x",
                  checked: [],
                },
                {
                  path: null,
                  line: null,
                  label: "nits",
                  depth: null,
                  aspect: null,
                  title: "細かい題",
                  body: "x",
                  checked: [],
                },
              ],
            },
          }),
        ],
      });
      await check(context, BODY);

      expect(
        ["概要の文", "題の文", "細かい題"].map((text) =>
          prompts[0]?.includes(text),
        ),
      ).toEqual([true, true, false]);
    });

    test("marks a review of another commit", async () => {
      const { context, prompts } = setUp({
        reviews: [reviewed({ headSha: "b".repeat(40) })],
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("いまの変更より前のコミットのもの");
    });

    test("does not mark a review of this commit", async () => {
      const { context, prompts } = setUp({ reviews: [reviewed()] });
      await check(context, BODY);

      expect(prompts[0]).not.toContain("いまの変更より前のコミットのもの");
    });

    test("takes the newest review", async () => {
      const { context, prompts } = setUp({
        reviews: [
          reviewed({
            report: { ...REPORT, summary: "新しい概要" },
            createdAt: new Date(NOW.getTime() + 1_000),
          }),
          reviewed({
            headSha: "c".repeat(40),
            report: { ...REPORT, summary: "古い概要" },
          }),
        ],
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("新しい概要");
    });

    test("does not take a review that did not finish", async () => {
      const { context, prompts } = setUp({
        reviews: [
          {
            ...reviewed(),
            outcome: "failed",
            reason: "no_report",
            report: null,
          },
        ],
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("PR 前のレビュー: 結果は渡していません");
    });

    test("gives the commands of the logs, the newest first, with the last result", async () => {
      const { context, prompts } = setUp({
        logs: {
          "run-1": {
            lines: [...ran("bun test", true), ...ran("bun lint", false)],
            headCut: false,
          },
        },
      });
      await check(context, BODY);

      expect(prompts[0]).toContain(
        "[成功] 1回 今回 bun lint\n[失敗] 1回 今回 bun test",
      );
    });

    test("counts a command that ran many times, and keeps its last result", async () => {
      const { context, prompts } = setUp({
        logs: {
          "run-1": {
            lines: [...ran("bun test", true), ...ran("bun test", false)],
            headCut: false,
          },
        },
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("[成功] 2回 今回 bun test");
    });

    test("marks a command that only an earlier run ran", async () => {
      const { context, prompts } = setUp({
        continues: "run-0",
        logs: { "run-0": { lines: ran("bun e2e", false), headCut: false } },
        others: [{ id: "run-0" }],
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("[成功] 1回 前の実行 bun e2e");
    });

    test("writes the places of this Mac in the commands as the short names", async () => {
      const { context, prompts } = setUp({
        local: {
          folders: [{ path: "/Users/someone", placeholder: "~" }],
          people: [],
          userName: "someone",
        },
        logs: { "run-1": log("cat /Users/someone/x.txt") },
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("cat ~/x.txt");
    });

    test("tells the judge that the list of the commands is not given when the log is incomplete", async () => {
      const { context, prompts } = setUp({
        logs: { "run-1": { lines: [], headCut: true } },
      });
      await check(context, BODY);

      expect(prompts[0]).toContain("作業ログが不完全なので、一覧を渡せません");
    });

    test("keeps a claim whose quote is in the body", async () => {
      const { context } = setUp({
        logs: { "run-1": log("bun run e2e") },
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "最後の結果は失敗",
          },
        ],
      });

      expect(await check(context, BODY)).toEqual({
        outcome: "complete",
        examined: 1,
        claims: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            source: "judge",
            reason: "最後の結果は失敗",
          },
        ],
      });
    });

    test("drops a claim whose quote is not in the body", async () => {
      const { context } = setUp({
        logs: { "run-1": log("bun run e2e") },
        judged: [
          { quote: "本文にない文", verdict: "contradicted", reason: "x" },
        ],
      });

      expect(await check(context, BODY)).toMatchObject({ claims: [] });
    });

    test("merges a claim of the judge with the claim of the rule when the quotes overlap", async () => {
      const { context } = setUp({
        judged: [
          {
            quote: "`bun run e2e` も流した",
            verdict: "unsupported",
            reason: "記録にない",
          },
        ],
      });

      expect(await check(context, BODY)).toMatchObject({
        claims: [unbacked("bun run e2e")],
      });
    });

    test("keeps the claim of the judge that the record contradicts, in place of the claim of the rule", async () => {
      const { context } = setUp({
        judged: [
          {
            quote: "`bun run e2e` も流した",
            verdict: "contradicted",
            reason: "失敗した",
          },
        ],
      });

      expect(await check(context, BODY)).toMatchObject({
        claims: [{ source: "judge", quote: "`bun run e2e` も流した" }],
      });
    });

    test("drops the claim whose reason holds a name of this Mac", async () => {
      const { context } = setUp({
        logs: { "run-1": log("bun run e2e") },
        local: {
          folders: [{ path: "/Users/someone", placeholder: "~" }],
          people: [],
          userName: "someone",
        },
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "/Users/someone/work の結果は失敗",
          },
        ],
      });

      expect(await check(context, BODY)).toMatchObject({ claims: [] });
    });

    test("scans the reasons before it keeps them", async () => {
      const { context, scans } = setUp({
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "A",
          },
          {
            quote: "`bun run e2e` も流した",
            verdict: "unsupported",
            reason: "B",
          },
        ],
      });
      await check(context, BODY);

      expect(scans.map((scan) => [scan.title, scan.body])).toEqual([
        ["", "A\nB"],
      ]);
    });

    test("also scans a reason as the record shows it, without an image address", async () => {
      const address =
        "https://github.com/user-attachments/assets/01234567-89ab-4cde-8f01-23456789abcd";
      const { context, scans } = setUp({
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: `gh<${address}>p_1`,
          },
        ],
      });
      await check(context, BODY);

      expect(scans.map((scan) => scan.body)).toEqual([
        `gh<${address}>p_1\nghp_1`,
      ]);
    });

    test("does not scan when the judge raised no claim", async () => {
      const { context, scans } = setUp();
      await check(context, BODY);

      expect(scans).toEqual([]);
    });

    test.each(["found", "failed"] as const)(
      "drops all the claims of the judge when the scan says %s",
      async (scan) => {
        const { context } = setUp({
          scan,
          judged: [
            {
              quote: "全部のテストが通った",
              verdict: "contradicted",
              reason: "A",
            },
          ],
        });

        expect(await check(context, BODY)).toMatchObject({
          outcome: "commands_only",
          reason: "leak",
          claims: [unbacked("bun run e2e")],
        });
      },
    );

    test("writes only the reason to the log when the scan finds something", async () => {
      const { context, logged } = setUp({
        scan: "found",
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "A",
          },
        ],
      });
      await check(context, BODY);

      expect(logged).toEqual([]);
    });

    test("lets the stop signal through, while the reasons are scanned", async () => {
      const { context, control } = setUp({
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "A",
          },
        ],
      });
      const stopping = {
        ...context,
        deps: {
          ...context.deps,
          leaks: {
            ...context.deps.leaks,
            scanText: async () => {
              control.stopAll();
              return { kind: "clean" as const };
            },
          },
        },
      };

      expect(await thrown(check(stopping, BODY))).toBeInstanceOf(RunStopped);
    });

    test.each([
      [
        "the cap of the money",
        new SessionCapReached("claim_check", "budget", "cap"),
        "budget_cap",
      ],
      [
        "the cap of the time",
        new SessionCapReached("claim_check", "time", "cap"),
        "time_cap",
      ],
      [
        "the limit of the money of the run",
        new RunFailure("budget_exceeded", "x"),
        "run_budget",
      ],
      [
        "the limit of the time of the run",
        new RunFailure("time_exceeded", "x"),
        "run_time",
      ],
      ["the usage limit", new UsageLimitReached(null), "usage_limited"],
      [
        "a failure of the agent",
        new RunFailure("agent_error", "x"),
        "agent_error",
      ],
      ["an unexpected failure", new Error("boom"), "agent_error"],
    ] as const)(
      "keeps the result of the commands and says why the judge was not made (%s)",
      async (_case, error, reason) => {
        const { context } = setUp({ judgeThrows: error });

        expect(await check(context, BODY)).toEqual({
          outcome: "commands_only",
          examined: 1,
          claims: [unbacked("bun run e2e")],
          reason,
        });
      },
    );

    test("says that no answer was read when the answer is not in the shape", async () => {
      const { context } = setUp({ unreadableAnswer: true });

      expect(await check(context, BODY)).toMatchObject({
        outcome: "commands_only",
        reason: "no_answer",
      });
    });

    test("does not ask again when the answer is not in the shape", async () => {
      const { context, prompts } = setUp({ unreadableAnswer: true });
      await check(context, BODY);

      expect(prompts).toHaveLength(1);
    });

    test("fails the check when neither the commands nor the judge could be done", async () => {
      const { context } = setUp({
        logs: { "run-1": new Error("EIO") },
        judgeThrows: new SessionCapReached("claim_check", "time", "cap"),
      });

      expect(await check(context, BODY)).toEqual({
        outcome: "failed",
        examined: 1,
        reason: "time_cap",
      });
    });

    test("writes the reason, and not the message, to the log", async () => {
      const { context, logged } = setUp({
        judgeThrows: new RunFailure("agent_error", "secret text of the agent"),
      });
      await check(context, BODY);

      expect(logged).toEqual([
        "The check of the claims in the pull request body of run run-1 did not finish:",
      ]);
    });

    test("hands an unexpected exception itself to the log, so that it is counted", async () => {
      const error = new TypeError("boom");
      const { context, loggedValues } = setUp({ judgeThrows: error });
      await check(context, BODY);

      expect(loggedValues).toEqual([error]);
    });

    test.each([
      ["a cap", new SessionCapReached("claim_check", "budget", "cap")],
      ["the usage limit", new UsageLimitReached(null)],
      ["a failure of the agent", new RunFailure("agent_error", "x")],
    ])(
      "hands only the reason to the log for %s, so that it is not counted",
      async (_case, error) => {
        const { context, loggedValues } = setUp({ judgeThrows: error });
        await check(context, BODY);

        expect(loggedValues.map((value) => typeof value)).toEqual(["string"]);
      },
    );

    test("lets a mismatch of the extension through, as the other launches do", async () => {
      const { context } = setUp({
        judgeThrows: new RunFailure("extension_mismatch", "ext changed"),
      });

      expect(await thrown(check(context, BODY))).toBeInstanceOf(RunFailure);
    });

    test("lets the stop signal through from the session", async () => {
      const { context } = setUp({ judgeThrows: new RunStopped() });

      expect(await thrown(check(context, BODY))).toBeInstanceOf(RunStopped);
    });

    test("does not save a result that it made", async () => {
      const { context, claimChecks } = setUp({
        judged: [
          {
            quote: "全部のテストが通った",
            verdict: "contradicted",
            reason: "A",
          },
        ],
      });
      await check(context, BODY);

      expect(claimChecks.rows().size).toBe(0);
    });
  });
});

describe("saveClaimCheck", () => {
  const CHECK: ClaimCheck = { outcome: "complete", examined: 0, claims: [] };

  test("saves the result with the run", () => {
    const { context, claimChecks } = setUp();
    saveClaimCheck(context, CHECK);

    expect(claimChecks.rows().get("run-1")).toEqual(CHECK);
  });

  test("replaces the result of the same run", () => {
    const { context, claimChecks } = setUp();
    saveClaimCheck(context, CHECK);
    saveClaimCheck(context, {
      outcome: "failed",
      examined: 1,
      reason: "error",
    });

    expect(claimChecks.rows().get("run-1")).toEqual({
      outcome: "failed",
      examined: 1,
      reason: "error",
    });
  });

  test("does not throw, and writes to the log, when it cannot save", () => {
    const { context, logged } = setUp({ saveFails: true });
    saveClaimCheck(context, CHECK);

    expect(logged).toEqual(["Failed to save the claim check of run run-1:"]);
  });
});

describe("savedClaimCheck", () => {
  const SAVED: ClaimCheck = { outcome: "complete", examined: 1, claims: [] };

  test("returns the result that this run saved", () => {
    const { context, claimChecks } = setUp();
    claimChecks.save("run-1", SAVED, NOW);

    expect(savedClaimCheck(context)).toEqual(SAVED);
  });

  test("returns nothing when this run saved none", () => {
    expect(savedClaimCheck(setUp().context)).toBeUndefined();
  });

  test("returns nothing, and writes to the log, when it cannot read", () => {
    const { context, logged } = setUp();
    const broken = {
      ...context,
      deps: {
        ...context.deps,
        claimChecks: {
          ...context.deps.claimChecks,
          find: (): never => {
            throw new Error("db is locked");
          },
        },
      },
    };

    expect([savedClaimCheck(broken), logged]).toEqual([
      undefined,
      ["Failed to read the claim check of run run-1:"],
    ]);
  });
});

describe("forgetClaimCheck", () => {
  test("removes the result of this run", () => {
    const { context, claimChecks } = setUp();
    claimChecks.save(
      "run-1",
      { outcome: "complete", examined: 0, claims: [] },
      NOW,
    );
    forgetClaimCheck(context);

    expect(claimChecks.rows().size).toBe(0);
  });

  test("keeps the result of the other runs", () => {
    const { context, claimChecks } = setUp();
    claimChecks.save(
      "run-0",
      { outcome: "complete", examined: 0, claims: [] },
      NOW,
    );
    forgetClaimCheck(context);

    expect(claimChecks.rows().size).toBe(1);
  });

  test("does not throw, and writes to the log, when it cannot remove", () => {
    const { context, logged } = setUp();
    const broken = {
      ...context,
      deps: {
        ...context.deps,
        claimChecks: {
          ...context.deps.claimChecks,
          remove: (): never => {
            throw new Error("db is locked");
          },
        },
      },
    };
    forgetClaimCheck(broken);

    expect(logged).toEqual(["Failed to remove the claim check of run run-1:"]);
  });
});

describe("carriedClaimCheck", () => {
  const EARLIER: ClaimCheck = { outcome: "complete", examined: 2, claims: [] };
  const NEWER: ClaimCheck = {
    outcome: "failed",
    examined: 3,
    reason: "log_incomplete",
  };

  test("returns the result of the run that made the pull request", () => {
    const { context, claimChecks } = setUp({ others: [{ id: "run-0" }] });
    claimChecks.save("run-0", EARLIER, NOW);

    expect(carriedClaimCheck(context, "run-0")).toEqual(EARLIER);
  });

  test("returns the result of the newest run of the pull request that has one", () => {
    const { context, claimChecks } = setUp({
      others: [
        { id: "run-3", originRunId: "run-0" },
        { id: "run-2", originRunId: "run-0" },
        { id: "run-0" },
      ],
    });
    claimChecks.save("run-0", EARLIER, NOW);
    claimChecks.save("run-2", NEWER, NOW);

    expect(carriedClaimCheck(context, "run-0")).toEqual(NEWER);
  });

  test("skips a newer run that has no result", () => {
    const { context, claimChecks } = setUp({
      others: [{ id: "run-2", originRunId: "run-0" }, { id: "run-0" }],
    });
    claimChecks.save("run-0", EARLIER, NOW);

    expect(carriedClaimCheck(context, "run-0")).toEqual(EARLIER);
  });

  test("does not return the result of this run", () => {
    const { context, claimChecks } = setUp({
      others: [{ id: "run-0" }],
    });
    claimChecks.save("run-1", NEWER, NOW);

    expect(carriedClaimCheck(context, "run-0")).toBeUndefined();
  });

  test("does not return the result of the run of another pull request", () => {
    const { context, claimChecks } = setUp({
      others: [{ id: "run-5", originRunId: "run-4" }, { id: "run-4" }],
    });
    claimChecks.save("run-5", NEWER, NOW);
    claimChecks.save("run-4", NEWER, NOW);

    expect(carriedClaimCheck(context, "run-0")).toBeUndefined();
  });

  test("returns nothing, and writes to the log, when it cannot read", () => {
    const { context, logged } = setUp();
    const broken = {
      ...context,
      deps: {
        ...context.deps,
        runs: {
          ...context.deps.runs,
          listByWorkItem: (): never => {
            throw new Error("db is locked");
          },
        },
      },
    };

    expect([carriedClaimCheck(broken, "run-0"), logged]).toEqual([
      undefined,
      ["Failed to read the claim check of the earlier runs of run run-1:"],
    ]);
  });
});
