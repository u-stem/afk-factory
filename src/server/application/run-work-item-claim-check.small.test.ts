import { describe, expect, test } from "bun:test";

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
import {
  createFakeClaimChecks,
  fakeContext,
} from "@/server/application/run-work-item-context.test-support";
import type { ClaimCheck } from "@/server/domain/pr-claim-check";
import type { RunLaunch } from "@/server/domain/run-launch";
import type { WorkLogLine } from "@/server/domain/work-log";

const NOW = new Date("2026-12-20T09:00:00.000Z");

const VERIFICATION = {
  checks: [{ name: "lint", run: "bunx oxlint --deny-warnings" }],
  protectedPaths: [],
};

const SECTION = "## 確認したこと\n\n";

function ran(command: string): WorkLogLine {
  return {
    kind: "tool_use",
    entryId: "0:0",
    at: null,
    id: "toolu_1",
    name: "Bash",
    input: { command },
    nested: false,
  };
}

function log(...commands: string[]): WorkLogSource {
  return { lines: commands.map(ran), headCut: false };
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
};

type Setup = {
  /** 実行の ID ごとの、作業ログ。ない実行は、空のログ。 */
  readonly logs?: Readonly<Record<string, WorkLogSource | Error>>;
  /** 起動の記録を持つ実行の ID。 */
  readonly launched?: readonly string[];
  /** 作業項目の、今の実行のほかの実行。新しい順。 */
  readonly others?: readonly Partial<Run>[];
  /** 保存の失敗。 */
  readonly saveFails?: true;
  /** 設定の `setup` のコマンド。 */
  readonly setup?: readonly string[];
  /** 今の実行が、作業のフォルダを借りる実行の ID。続きの実行にする。 */
  readonly continues?: string;
};

function setUp(options: Setup = {}) {
  const claimChecks = createFakeClaimChecks();
  const logged: string[] = [];
  const reads: string[] = [];
  const control = createRunControl();
  const base = fakeContext(NOW);
  const others: readonly Run[] = (options.others ?? []).map((other) => ({
    ...base.run,
    ...other,
  }));
  const context = fakeContext(NOW, {
    run: { ...base.run, continuesRunId: options.continues ?? null },
    stop: control.begin("run-1"),
    config: {
      setup: [...(options.setup ?? [])],
      checks: [],
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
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
        read: async (runId) => {
          reads.push(runId);
          const found = options.logs?.[runId] ?? EMPTY_LOG;
          if (found instanceof Error) throw found;
          return found;
        },
      },
      logError: (message) => {
        logged.push(message);
      },
    },
  });
  return { context, claimChecks, logged, reads, control };
}

function check(
  context: ReturnType<typeof setUp>["context"],
  body: string,
  standIn = false,
): Promise<ClaimCheck> {
  return checkBodyClaims(context, {
    body,
    standIn,
    verification: VERIFICATION,
  });
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe("checkBodyClaims", () => {
  test("finds nothing to check when the body holds no command", async () => {
    const { context } = setUp();

    expect(
      await check(context, "## 何を変えたか\n\n`bun dev` で試せます"),
    ).toEqual({ outcome: "checked", examined: 0, claims: [] });
  });

  test("does not read a log when the body holds no command", async () => {
    const { context, reads } = setUp();
    await check(context, "なし");

    expect(reads).toEqual([]);
  });

  test("does not check a body that the factory put in place of the agent's", async () => {
    const { context, reads } = setUp();
    const result = await check(context, `${SECTION}\`bun run e2e\``, true);

    expect([result, reads]).toEqual([
      { outcome: "failed", examined: 1, reason: "stand_in" },
      [],
    ]);
  });

  test("backs a command that the agent ran in this run", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun run e2e") } });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
      outcome: "checked",
      examined: 1,
      claims: [],
    });
  });

  test("reports a command that no record backs", async () => {
    const { context } = setUp({ logs: { "run-1": log("bun test") } });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
      outcome: "checked",
      examined: 1,
      claims: [
        { quote: "bun run e2e", verdict: "unsupported", source: "rule" },
      ],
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
        outcome: "checked",
        examined: 1,
        claims: [
          { quote: "bun run e2e", verdict: "unsupported", source: "rule" },
        ],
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

  test("says that the log is incomplete when the head of a log was not read", async () => {
    const { context } = setUp({
      logs: { "run-1": { lines: [ran("bun run e2e")], headCut: true } },
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
      outcome: "failed",
      examined: 1,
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
      outcome: "failed",
      reason: "log_incomplete",
    });
  });

  test("says that the log is incomplete when a run that started the agent has an empty log", async () => {
    const { context } = setUp({
      continues: "run-0",
      logs: { "run-1": log("bun test") },
      launched: ["run-0"],
      others: [{ id: "run-0" }],
    });

    expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
      outcome: "failed",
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
      outcome: "checked",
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

  describe("when something goes wrong", () => {
    test("does not throw and says that the check failed when a log cannot be read", async () => {
      const { context } = setUp({ logs: { "run-1": new Error("EIO") } });

      expect(await check(context, `${SECTION}\`bun run e2e\``)).toEqual({
        outcome: "failed",
        examined: 1,
        reason: "error",
      });
    });

    test("writes the failure to the log", async () => {
      const { context, logged } = setUp({
        logs: { "run-1": new Error("EIO") },
      });
      await check(context, `${SECTION}\`bun run e2e\``);

      expect(logged).toEqual([
        "Failed to check the commands in the pull request body of run run-1:",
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

      expect(await check(broken, `${SECTION}\`bun run e2e\``)).toMatchObject({
        reason: "error",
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

    expect(result.outcome === "checked" ? result.claims.length : -1).toBe(50);
  });

  describe("the work on the logs", () => {
    test("says that the log is incomplete when the commands of the logs are more than the limit", async () => {
      const big = Array.from(
        { length: 150 },
        (_, n) => `bun x ${"a".repeat(9_000)}${n}`,
      );
      const { context } = setUp({ logs: { "run-1": log(...big) } });

      expect(await check(context, `${SECTION}\`bun run e2e\``)).toMatchObject({
        outcome: "failed",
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
        outcome: "checked",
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
        outcome: "checked",
        claims: [],
      });
    });

    test("reads the logs one run at a time", async () => {
      const { context, reads } = setUp({
        continues: "run-0",
        others: [{ id: "run-0" }, { id: "run-2", originRunId: "run-0" }],
      });
      await check(context, `${SECTION}\`bun run e2e\``);

      expect(reads).toEqual(["run-1", "run-0", "run-2"]);
    });
  });
});

describe("saveClaimCheck", () => {
  const CHECK: ClaimCheck = { outcome: "checked", examined: 0, claims: [] };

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
  const SAVED: ClaimCheck = { outcome: "checked", examined: 1, claims: [] };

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
      { outcome: "checked", examined: 0, claims: [] },
      NOW,
    );
    forgetClaimCheck(context);

    expect(claimChecks.rows().size).toBe(0);
  });

  test("keeps the result of the other runs", () => {
    const { context, claimChecks } = setUp();
    claimChecks.save(
      "run-0",
      { outcome: "checked", examined: 0, claims: [] },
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
  const EARLIER: ClaimCheck = { outcome: "checked", examined: 2, claims: [] };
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
