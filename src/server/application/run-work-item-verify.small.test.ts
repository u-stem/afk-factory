import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import {
  BASE,
  BRANCH,
  fakeContext,
  HEAD,
  NO_GIT,
  TRAILER,
} from "@/server/application/run-work-item-context.test-support";
import {
  committedShas,
  verifyWithFixes,
} from "@/server/application/run-work-item-verify";
import { UNRECORDED_COMMIT_TRAILER } from "@/server/domain/commit-signature";
import type { RunKind } from "@/server/domain/run-kind";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const SIGNED = { sha: HEAD, message: `feat: add search\n\n${TRAILER}` };

// 着手のコミットと範囲の起点が違う文脈で、検証が読む範囲を記録する。
function setUp() {
  const ranges: [string, string, string][] = [];
  const context = fakeContext(NOW, {
    deps: {
      git: {
        ...NO_GIT,
        currentBranch: async () => BRANCH,
        isClean: async () => true,
        isAncestor: async () => true,
        branchHead: async () => HEAD,
        commitsBetween: async (fullName, from, to) => {
          ranges.push([fullName, from, to]);
          return [SIGNED];
        },
      },
    },
  });
  return { context, ranges };
}

describe("verifyWithFixes", () => {
  test("checks the commits from the range base to the head of the branch", async () => {
    const { context, ranges } = setUp();

    await verifyWithFixes(context);

    expect(ranges).toEqual([["acme/blog", BASE, HEAD]]);
  });

  test("returns the time of the checks that passed, without the failed ones and the fix", async () => {
    const { context } = setUp();
    let now = NOW.getTime();
    // 1回目は落ちて4秒、直しに100秒、2回目は通って7秒かかる。
    const runs = [
      { ok: false, ms: 4_000 },
      { ok: true, ms: 7_000 },
    ];

    const verified = await verifyWithFixes({
      ...context,
      config: {
        setup: [],
        checks: [{ name: "test", run: "bun test" }],
        prTemplate: null,
        protectedPaths: [],
        workflowChanges: "hold",
      },
      deps: { ...context.deps, clock: { now: () => new Date(now) } },
      usage: {
        ...context.usage,
        budgetLeft: () => 100,
        runCommand: async () => {
          const next = runs.shift();
          now += next?.ms ?? 0;
          return { ok: next?.ok === true, output: "" };
        },
      },
      session: {
        ...context.session,
        work: async () => {
          now += 100_000;
          return {
            kind: "completed",
            sessionId: "s",
            totalCostUsd: 0,
            resultText: "done",
            structuredOutput: null,
            durationMs: 0,
            rateLimit: null,
          };
        },
      },
    });

    expect(verified.checkMs).toBe(7_000);
  });
});

describe("verifyWithFixes with the signature of the run", () => {
  const OWN = "Made by the factory\n\nReviewed-by: A";
  const EARLIER = "By: the earlier setting";
  const base = fakeContext(NOW).run;

  // 直しの上限に達した実行にして、足りない署名を、すぐ失敗として返させる。
  function verifyOf(
    message: string,
    options: {
      readonly run?: Partial<Run>;
      readonly runKind?: RunKind;
      readonly others?: readonly Run[];
      readonly fixCount?: number;
    } = {},
  ) {
    const { context } = setUp();
    const prompts: string[] = [];
    const result = verifyWithFixes({
      ...context,
      deps: {
        ...context.deps,
        runs: {
          ...context.deps.runs,
          listByWorkItem: () => options.others ?? [],
        },
        git: {
          ...context.deps.git,
          commitsBetween: async () => [{ sha: HEAD, message }],
        },
      },
      run: {
        ...context.run,
        fixCount: options.fixCount ?? 2,
        commitSignature: OWN,
        ...options.run,
      },
      runKind: options.runKind ?? { kind: "new" },
      usage: { ...context.usage, budgetLeft: () => 100 },
      session: {
        ...context.session,
        work: async (prompt) => {
          prompts.push(prompt);
          throw new Error("asked for a fix");
        },
      },
    }).then(
      () => "passed",
      (error: unknown) => error,
    );
    return { result, prompts };
  }

  test.each([
    ["every line", `feat: a\n\n${OWN}`],
    ["no empty line", "feat: a\n\nMade by the factory\nReviewed-by: A"],
  ])("passes a commit that has the signature (%s)", async (_case, message) => {
    expect(await verifyOf(message).result).toBe("passed");
  });

  test.each([
    ["only some of the lines", "feat: a\n\nMade by the factory"],
    ["another order", "feat: a\n\nReviewed-by: A\nMade by the factory"],
    ["inside a line", "feat: a\n\nMade by the factory\nReviewed-by: A B"],
    ["the default line", `feat: a\n\n${TRAILER}`],
  ])(
    "stops at a commit without the whole signature (%s)",
    async (_case, message) => {
      expect(await verifyOf(message).result).toMatchObject({
        kind: "missing_trailer",
      });
    },
  );

  test("writes every line of the signature in one line of the detail of the failure", async () => {
    expect(await verifyOf("feat: a").result).toMatchObject({
      message: `commits without the commit signature: ${HEAD.slice(0, 7)} (the signature: "Made by the factory\\n\\nReviewed-by: A")`,
    });
  });

  test("shows every line of the signature to the agent in a tag", async () => {
    const { result, prompts } = verifyOf("feat: a", { fixCount: 0 });
    await result;

    expect(prompts[0]).toEndWith(
      `<commit-signature-nonce>\n${OWN}\n</commit-signature-nonce>`,
    );
  });

  test("asks a run without a record for the former default line", async () => {
    const run = { commitSignature: null };

    expect([
      await verifyOf(`feat: a\n\n${UNRECORDED_COMMIT_TRAILER}`, { run }).result,
      await verifyOf(`feat: a\n\n${OWN}`, { run }).result,
    ]).toEqual([
      "passed",
      expect.objectContaining({ kind: "missing_trailer" }),
    ]);
  });

  describe("in a continuation", () => {
    const CONTINUED = {
      run: { id: "run-3", attempt: 3, continuesRunId: "run-1" },
      runKind: { kind: "continuation", continuesRunId: "run-1" },
    } as const;
    const earlier = (overrides: Partial<Run>): Run => ({
      ...base,
      id: "run-1",
      attempt: 1,
      originRunId: null,
      continuesRunId: null,
      commitSignature: EARLIER,
      ...overrides,
    });
    const MESSAGE = `feat: a\n\n${EARLIER}`;

    test.each<[string, Partial<Run>]>([
      ["the run that owns the worktree", {}],
      [
        "an earlier continuation",
        { id: "run-2", attempt: 2, continuesRunId: "run-1" },
      ],
    ])("passes a commit with the signature of %s", async (_case, overrides) => {
      const { result } = verifyOf(MESSAGE, {
        ...CONTINUED,
        others: [earlier(overrides)],
      });

      expect(await result).toBe("passed");
    });

    test("passes the former default line of an earlier run without a record", async () => {
      const { result } = verifyOf(`feat: a\n\n${UNRECORDED_COMMIT_TRAILER}`, {
        ...CONTINUED,
        others: [earlier({ commitSignature: null })],
      });

      expect(await result).toBe("passed");
    });

    test.each<[string, Partial<Run>]>([
      ["on another worktree", { id: "run-0" }],
      ["that revised a pull request", { id: "run-2", originRunId: "run-1" }],
      ["that started later", { attempt: 4 }],
    ])("does not pass the signature of a run %s", async (_case, overrides) => {
      const { result } = verifyOf(MESSAGE, {
        ...CONTINUED,
        others: [earlier(overrides)],
      });

      expect(await result).toMatchObject({ kind: "missing_trailer" });
    });
  });

  test.each<[string, RunKind]>([
    ["a new run", { kind: "new" }],
    ["a revision", { kind: "revision", originRunId: "run-0" }],
    [
      "a redo of a document",
      { kind: "gate_redo", continuesRunId: "run-0", document: "design" },
    ],
  ])(
    "does not pass the signature of an earlier run in %s",
    async (_case, runKind) => {
      const { result } = verifyOf(`feat: a\n\n${EARLIER}`, {
        run: { attempt: 2 },
        runKind,
        others: [{ ...base, attempt: 1, commitSignature: EARLIER }],
      });

      expect(await result).toMatchObject({ kind: "missing_trailer" });
    },
  );
});

describe("verifyWithFixes on a branch that has not moved", () => {
  test("fails with no_commits when the branch is still at the range base", async () => {
    const { context } = setUp();
    const unmoved = {
      ...context,
      deps: {
        ...context.deps,
        git: {
          ...context.deps.git,
          branchHead: async () => BASE,
          commitsBetween: async () => [],
        },
      },
    };

    const failure = await verifyWithFixes(unmoved).catch(
      (caught: unknown) => caught,
    );

    expect(failure).toMatchObject({ kind: "no_commits" });
  });
});

describe("verifyWithFixes without a branch", () => {
  test("fails with no_commits when the branch cannot be read", async () => {
    const { context } = setUp();
    const noBranch = {
      ...context,
      deps: {
        ...context.deps,
        git: { ...context.deps.git, branchHead: async () => undefined },
      },
    };

    const failure = await verifyWithFixes(noBranch).catch(
      (caught: unknown) => caught,
    );

    expect(failure).toMatchObject({ kind: "no_commits" });
  });
});

describe("verifyWithFixes when the budget cannot be read", () => {
  test("passes on an error that is not a failure of the run", async () => {
    const { context } = setUp();
    const broken = {
      ...context,
      deps: {
        ...context.deps,
        git: { ...context.deps.git, isClean: async () => false },
      },
      usage: {
        ...context.usage,
        budgetLeft: () => {
          throw new Error("the clock broke");
        },
      },
    };

    const failure = await verifyWithFixes(broken).catch(
      (caught: unknown) => caught,
    );

    expect(failure).toMatchObject({ message: "the clock broke" });
  });
});

describe("verifyWithFixes when no fix can be paid for", () => {
  // 作業のフォルダにコミットしていない変更があるので、検証は通らない。残りの金額だけを替える。
  const failing = (budgetLeft: () => number) => {
    const { context } = setUp();
    return {
      ...context,
      deps: {
        ...context.deps,
        git: { ...context.deps.git, isClean: async () => false },
      },
      usage: { ...context.usage, budgetLeft },
    };
  };

  test("marks the failure when the budget left is below the minimum of a fix", async () => {
    const failure = await verifyWithFixes(failing(() => 0.2)).catch(
      (caught: unknown) => caught,
    );

    expect(failure).toMatchObject({
      kind: "checks_failed",
      fixNotStarted: true,
    });
  });

  test("does not mark the failure that the fixes ran out", async () => {
    const context = failing(() => 100);
    const failure = await verifyWithFixes({
      ...context,
      run: { ...context.run, fixCount: 2 },
    }).catch((caught: unknown) => caught);

    expect(failure).toMatchObject({
      kind: "checks_failed",
      fixNotStarted: false,
    });
  });
});

describe("committedShas", () => {
  test("lists the commits from the range base to the head of the branch", async () => {
    const { context, ranges } = setUp();

    await committedShas(context, HEAD);

    expect(ranges).toEqual([["acme/blog", BASE, HEAD]]);
  });
});
