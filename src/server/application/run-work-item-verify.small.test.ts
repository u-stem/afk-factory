import { describe, expect, test } from "bun:test";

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

describe("committedShas", () => {
  test("lists the commits from the range base to the head of the branch", async () => {
    const { context, ranges } = setUp();

    await committedShas(context, HEAD);

    expect(ranges).toEqual([["acme/blog", BASE, HEAD]]);
  });
});
