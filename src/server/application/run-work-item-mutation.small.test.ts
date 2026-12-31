import { describe, expect, test } from "bun:test";

import type { TreeFileRead } from "@/server/application/ports/git-workspace";
import type { MutationReportRead } from "@/server/application/ports/mutation-report";
import { RunStopped } from "@/server/application/run-control";
import { RunFailure } from "@/server/application/run-work-item-context";
import {
  BRANCH,
  createFakeMutationTests,
  fakeContext,
  HEAD,
  NO_GIT,
  START,
} from "@/server/application/run-work-item-context.test-support";
import {
  runMutationTest,
  settleInterruptedMutation,
} from "@/server/application/run-work-item-mutation";
import type { Mutant, MutationTest } from "@/server/domain/mutation-test";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const MINUTE = 60_000;
const WRITTEN = "/data/runs/run-1/out/mutation-report.json";
const REPORT_PATH = "/data/runs/run-1/mutation-report.json";
const OTHER = "d".repeat(40);

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,2 +1,3 @@",
  " const a = 1;",
  "+if (a > 0) run();",
  " const b = 2;",
].join("\n");

const SURVIVED: Mutant = {
  path: "src/a.ts",
  status: "Survived",
  mutatorName: "EqualityOperator",
  location: { start: { line: 2, column: 5 }, end: { line: 2, column: 10 } },
  replacement: "a >= 0",
};
const UNCHANGED: Mutant = {
  ...SURVIVED,
  location: { start: { line: 1, column: 1 }, end: { line: 1, column: 5 } },
};

const STARTED: MutationTest = {
  runId: "run-1",
  headSha: HEAD,
  createdAt: NOW,
  state: "started",
};

type Options = {
  readonly mutation?: false;
  readonly timeLeft?: number | Error;
  /** PR 前のレビューの時間の上限(ミリ秒)。省くと、既定。 */
  readonly reviewMs?: number;
  readonly diffThrows?: Error;
  readonly clearThrows?: Error;
  readonly report?: MutationReportRead;
  readonly result?: { ok: boolean; output: string; timedOut?: boolean } | Error;
  /** コマンドが、作業のフォルダに残すもの。 */
  readonly leaves?: "changes" | "commit" | "other branch";
  readonly restoreThrows?: Error;
  /** 作業のフォルダの状態を読むと、投げる例外。 */
  readonly statusThrows?: Error;
  readonly source?: TreeFileRead | Error;
  readonly initial?: readonly MutationTest[];
};

function setUp(options: Options = {}) {
  const git = { branch: BRANCH, tip: HEAD, dirty: false };
  const leave = () => {
    if (options.leaves === "changes") git.dirty = true;
    if (options.leaves === "commit") git.tip = OTHER;
    if (options.leaves === "other branch") git.branch = "other";
  };
  const events: string[] = [];
  const runs: { command: string; options: unknown }[] = [];
  const logged: string[] = [];
  const tests = createFakeMutationTests(options.initial);
  const base = fakeContext(NOW);
  const { prePrReview } = base.stageLimits;
  const context = fakeContext(NOW, {
    stageLimits: {
      ...base.stageLimits,
      prePrReview: {
        ...prePrReview,
        capMs: options.reviewMs ?? prePrReview.capMs,
      },
    },
    usage: {
      ...base.usage,
      timeLeft: () => {
        if (options.timeLeft instanceof Error) throw options.timeLeft;
        return options.timeLeft ?? 100 * MINUTE;
      },
      runCommand: async (command, given) => {
        events.push(`run while ${tests.rows()[0]?.state}`);
        runs.push({ command, options: given });
        leave();
        if (options.result instanceof Error) throw options.result;
        return options.result ?? { ok: true, output: "" };
      },
    },
    config: {
      setup: [],
      checks: [{ name: "test", run: "bun test" }],
      ...(options.mutation === false
        ? {}
        : { mutation: { run: "bun mutate" } }),
      prTemplate: null,
      protectedPaths: [],
      workflowChanges: "hold",
    },
    deps: {
      mutationTests: tests,
      runOutputs: {
        prepare: async ({ written }) => {
          events.push(`clear ${written}`);
          if (options.clearThrows !== undefined) throw options.clearThrows;
        },
        take: async ({ written, kept }) => {
          events.push(`take ${written} ${kept}`);
        },
      },
      mutationReport: {
        read: async (path) => {
          events.push(`read ${path}`);
          return (
            options.report ?? { kind: "report", mutants: [SURVIVED, UNCHANGED] }
          );
        },
      },
      git: {
        ...NO_GIT,
        textDiff: async (_repository, from, to) => {
          events.push(`diff ${from} ${to}`);
          if (options.diffThrows !== undefined) throw options.diffThrows;
          return DIFF;
        },
        currentBranch: async () => {
          if (options.statusThrows !== undefined) throw options.statusThrows;
          return git.branch;
        },
        branchHead: async () => git.tip,
        isClean: async () => !git.dirty,
        restoreWorktree: async (_repository, _path, branch, sha) => {
          events.push(`restore ${branch} ${sha}`);
          if (options.restoreThrows !== undefined) throw options.restoreThrows;
        },
        readTreeFile: async (_repository, sha, path) => {
          events.push(`source ${sha} ${path}`);
          if (options.source instanceof Error) throw options.source;
          return (
            options.source ?? {
              kind: "text",
              text: "const a = 1;\nif (a > 0) run();\nconst b = 2;\n",
            }
          );
        },
      },
      log: (message) => {
        logged.push(message);
      },
      logError: (message, error) => {
        logged.push(`${message} ${String(error)}`);
      },
    },
  });
  leave();
  if (options.initial === undefined) {
    // 始めは、検証したコミットのまま。コマンドが残すものは、流したときに現れる。
    Object.assign(git, { branch: BRANCH, tip: HEAD, dirty: false });
  }
  return {
    run: () => runMutationTest(context, HEAD),
    settle: () => settleInterruptedMutation(context),
    tests,
    events,
    runs,
    logged,
  };
}

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

// 記録した理由。理由のない記録は null。
const reasonsOf = (world: ReturnType<typeof setUp>) =>
  world.tests.rows().map((one) => ("reason" in one ? one.reason : one.state));

describe("runMutationTest", () => {
  test("does nothing without a command in the config", async () => {
    const world = setUp({ mutation: false });

    const survivors = await world.run();

    expect([survivors, world.events, world.tests.rows()]).toEqual([
      undefined,
      [],
      [],
    ]);
  });

  test("clears the old report, writes a started record, runs, and then reads the report", async () => {
    const world = setUp();

    await world.run();

    expect(world.events).toEqual([
      `diff ${START} ${HEAD}`,
      `clear ${WRITTEN}`,
      "run while started",
      `take ${WRITTEN} ${REPORT_PATH}`,
      `read ${REPORT_PATH}`,
      `source ${HEAD} src/a.ts`,
    ]);
  });

  test("gives the command five minutes, the base commit and the path of the report", async () => {
    const world = setUp();

    await world.run();

    expect(world.runs).toEqual([
      {
        command: "bun mutate",
        options: {
          timeoutMs: 5 * MINUTE,
          env: { AFK_MUTATION_BASE: START, AFK_MUTATION_REPORT: WRITTEN },
        },
      },
    ]);
  });

  test("returns the survivors on the changed lines, with the code of the verified commit", async () => {
    expect(await setUp().run()).toEqual({
      mutants: [
        {
          path: "src/a.ts",
          start: { line: 2, column: 5 },
          end: { line: 2, column: 10 },
          mutator: "EqualityOperator",
          original: "a > 0",
          replacement: "a >= 0",
        },
      ],
      omitted: 0,
    });
  });

  test("records how many mutants were on the changed lines and how many were handed", async () => {
    const world = setUp({
      report: {
        kind: "report",
        mutants: [SURVIVED, { ...SURVIVED, status: "Killed" }, UNCHANGED],
      },
    });

    await world.run();

    expect(world.tests.rows()).toEqual([
      {
        runId: "run-1",
        headSha: HEAD,
        createdAt: NOW,
        state: "finished",
        outcome: "reported",
        reason: null,
        mutantCount: 2,
        handedCount: 1,
      },
    ]);
  });

  test("reads the report of a command that failed", async () => {
    const world = setUp({ result: { ok: false, output: "below threshold" } });

    expect((await world.run())?.mutants).toHaveLength(1);
  });

  test("replaces the record of an earlier entry that ran on the same commit", async () => {
    const world = setUp({ initial: [STARTED] });

    await world.run();

    expect(reasonsOf(world)).toEqual([null]);
  });

  test.each([
    ["the time left is short", { timeLeft: 20 * MINUTE - 1 }, "time_short"],
    [
      "the time left is short for the review time that was set",
      { timeLeft: 30 * MINUTE - 1, reviewMs: 20 * MINUTE },
      "time_short",
    ],
    [
      "no time is left",
      { timeLeft: new RunFailure("time_exceeded", "used up") },
      "time_short",
    ],
    [
      "the diff cannot be read",
      { diffThrows: new Error("git failed") },
      "diff_unreadable",
    ],
    [
      "the old report cannot be removed",
      { clearThrows: new Error("EACCES") },
      "report_unreadable",
    ],
  ] as const)(
    "does not run the command and records why when %s",
    async (_case, options, reason) => {
      const world = setUp(options);

      const survivors = await world.run();

      expect([survivors, world.runs, reasonsOf(world)]).toEqual([
        undefined,
        [],
        [reason],
      ]);
    },
  );

  test.each([
    ["wrote no report", { report: { kind: "missing" } }, "no_report"],
    [
      "wrote a malformed report",
      { report: { kind: "invalid" } },
      "report_invalid",
    ],
    [
      "wrote a report that cannot be read",
      { report: { kind: "unreadable" } },
      "report_unreadable",
    ],
    [
      "ran out of time",
      { result: { ok: false, output: "", timedOut: true } },
      "timed_out",
    ],
    [
      "used up the time of the run",
      { result: new RunFailure("time_exceeded", "used up") },
      "timed_out",
    ],
    [
      "lost its sandbox",
      { result: new RunFailure("sandbox_failed", "no daemon") },
      "sandbox_failed",
    ],
  ] as const)(
    "goes on without a result and records why when the command %s",
    async (_case, options, reason) => {
      const world = setUp(options);

      const survivors = await world.run();

      expect([survivors, reasonsOf(world), world.logged]).toEqual([
        undefined,
        [reason],
        [`The mutation test of run run-1 has no result: reason=${reason}`],
      ]);
    },
  );

  test("does not read the report of a command that ran out of time", async () => {
    const world = setUp({ result: { ok: false, output: "", timedOut: true } });

    await world.run();

    expect(world.events).not.toContain(`read ${REPORT_PATH}`);
  });

  test.each([["changes"], ["commit"], ["other branch"]] as const)(
    "puts the worktree back before it reads the report when the command left: %s",
    async (leaves) => {
      const world = setUp({ leaves });

      await world.run();

      expect(world.events.slice(3, 6)).toEqual([
        `restore ${BRANCH} ${HEAD}`,
        `take ${WRITTEN} ${REPORT_PATH}`,
        `read ${REPORT_PATH}`,
      ]);
    },
  );

  test("puts the worktree back after a command that ran out of time", async () => {
    const world = setUp({
      leaves: "changes",
      result: { ok: false, output: "", timedOut: true },
    });

    await world.run();

    expect(world.events.at(-1)).toBe(`restore ${BRANCH} ${HEAD}`);
  });

  test("puts the worktree back when its state cannot be read", async () => {
    const world = setUp({ statusThrows: new Error("not a git repository") });

    await world.run();

    expect(world.events).toContain(`restore ${BRANCH} ${HEAD}`);
  });

  test("fails the run when the worktree cannot be put back", async () => {
    const world = setUp({
      leaves: "changes",
      restoreThrows: new Error("index.lock"),
    });

    expect(await thrown(world.run())).toEqual(
      new RunFailure(
        "publish_failed",
        "could not put the branch back to the verified commit after the mutation test command",
      ),
    );
  });

  test.each([
    ["a pause", new RunStopped()],
    ["another failure", new RunFailure("agent_error", "x")],
  ])("lets %s through and keeps the started record", async (_case, error) => {
    const world = setUp({ result: error });

    const caught = await thrown(world.run());

    expect([caught, world.tests.rows()]).toEqual([error, [STARTED]]);
  });

  test.each([
    ["is not there", { kind: "absent" } as const],
    ["cannot be read", new Error("git failed")],
  ])(
    "hands a mutant without the code when the file %s",
    async (_case, source) => {
      const world = setUp({ source });

      expect((await world.run())?.mutants[0]?.original).toBeNull();
    },
  );
});

describe("settleInterruptedMutation", () => {
  test.each([["changes"], ["commit"], ["other branch"]] as const)(
    "puts the worktree back and drops the record when the command left: %s",
    async (leaves) => {
      const world = setUp({ initial: [STARTED], leaves });

      await world.settle();

      expect([world.events, world.tests.rows()]).toEqual([
        [`restore ${BRANCH} ${HEAD}`],
        [],
      ]);
    },
  );

  test("only drops the record when the command left nothing", async () => {
    const world = setUp({ initial: [STARTED] });

    await world.settle();

    expect([world.events, world.tests.rows()]).toEqual([[], []]);
  });

  test("keeps the record when the worktree cannot be put back", async () => {
    const world = setUp({
      initial: [STARTED],
      leaves: "commit",
      restoreThrows: new Error("index.lock"),
    });

    await thrown(world.settle());

    expect(world.tests.rows()).toEqual([STARTED]);
  });

  test("leaves a finished record alone", async () => {
    const finished: MutationTest = {
      ...STARTED,
      state: "finished",
      outcome: "no_result",
      reason: "no_report",
      mutantCount: null,
      handedCount: null,
    };
    const world = setUp({ initial: [finished], leaves: "changes" });

    await world.settle();

    expect([world.events, world.tests.rows()]).toEqual([[], [finished]]);
  });
});
