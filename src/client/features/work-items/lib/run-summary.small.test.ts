import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import {
  currentPullRequestOf,
  currentRiskOf,
  currentRunOf,
} from "@/client/features/work-items/lib/run-summary";

describe("currentRunOf", () => {
  const runs = [{ attempt: 2 }, { attempt: 1 }];

  test.each<WorkItemStatus>([
    "running",
    "in_review",
    "failed",
    "done",
    "canceled",
  ])("picks the newest run (%s)", (status) => {
    expect(currentRunOf(status, runs)).toEqual({ attempt: 2 });
  });

  test("has no current run while the item waits again", () => {
    expect(currentRunOf("todo", runs)).toBeUndefined();
  });

  test("has no current run before the first run", () => {
    expect(currentRunOf("running", [])).toBeUndefined();
  });
});

describe("currentPullRequestOf", () => {
  const PR_URL = "https://github.com/example/repo/pull/34";

  test("gives the pull request of the current run", () => {
    expect(currentPullRequestOf({ prNumber: 34, prUrl: PR_URL })).toEqual({
      number: 34,
      url: PR_URL,
    });
  });

  test.each<
    [string, { prNumber: number | null; prUrl: string | null } | undefined]
  >([
    ["no current run", undefined],
    ["no number", { prNumber: null, prUrl: PR_URL }],
    ["no URL", { prNumber: 34, prUrl: null }],
  ])("gives nothing (%s)", (_case, run) => {
    expect(currentPullRequestOf(run)).toBeUndefined();
  });
});

describe("currentRiskOf", () => {
  const HIGH = {
    tier: "high",
    reasons: [{ code: "migrations", reason: "DB の migration を変えた" }],
  } as const;
  const LOW = { tier: "low", reasons: [] } as const;

  function run(prNumber: number | null, risk: typeof HIGH | typeof LOW | null) {
    return { prNumber, risk };
  }

  test("gives the risk of the current run", () => {
    expect(currentRiskOf("in_review", [run(34, HIGH), run(34, LOW)])).toBe(
      HIGH,
    );
  });

  test("falls back to the newest run of the same pull request that has one", () => {
    expect(currentRiskOf("in_review", [run(34, null), run(34, HIGH)])).toBe(
      HIGH,
    );
  });

  test("does not take the risk of a run of another pull request", () => {
    expect(
      currentRiskOf("in_review", [run(35, null), run(34, HIGH)]),
    ).toBeUndefined();
  });

  test("has no risk while the item waits again", () => {
    expect(currentRiskOf("todo", [run(34, HIGH)])).toBeUndefined();
  });

  test("has no risk before the pull request is made", () => {
    expect(currentRiskOf("running", [run(null, HIGH)])).toBeUndefined();
  });

  test("has no risk before the first run", () => {
    expect(currentRiskOf("running", [])).toBeUndefined();
  });
});
