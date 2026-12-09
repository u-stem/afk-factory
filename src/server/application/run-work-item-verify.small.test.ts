import { describe, expect, test } from "bun:test";

import {
  BASE,
  BRANCH,
  fakeContext,
  HEAD,
  NO_GIT,
  TRAILER,
  WORKTREE,
} from "@/server/application/run-work-item-context.test-support";
import {
  committedShas,
  verifyWithFixes,
} from "@/server/application/run-work-item-verify";

const NOW = new Date("2026-12-09T09:00:00.000Z");
const SIGNED = { sha: HEAD, message: `feat: add search\n\n${TRAILER}` };

// 着手のコミットと範囲の起点が違う文脈で、検証が読む範囲を記録する。
function setUp() {
  const ranges: [string, string][] = [];
  const context = fakeContext(NOW, {
    deps: {
      git: {
        ...NO_GIT,
        currentBranch: async () => BRANCH,
        isClean: async () => true,
        commitsSince: async (path, from) => {
          ranges.push([path, from]);
          return [SIGNED];
        },
      },
    },
  });
  return { context, ranges };
}

describe("verifyWithFixes", () => {
  test("checks the commits since the range base", async () => {
    const { context, ranges } = setUp();

    await verifyWithFixes(context);

    expect(ranges).toEqual([[WORKTREE, BASE]]);
  });
});

describe("committedShas", () => {
  test("lists the commits since the range base", async () => {
    const { context, ranges } = setUp();

    await committedShas(context);

    expect(ranges).toEqual([[WORKTREE, BASE]]);
  });
});
