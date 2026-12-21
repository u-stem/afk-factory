import { describe, expect, test } from "bun:test";

import {
  currentAutoReviewOf,
  currentPullRequestOf,
  currentRiskOf,
} from "@/client/features/work-items/lib/run-summary";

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

describe("currentAutoReviewOf", () => {
  const REQUESTED = {
    reasons: [{ code: "high_risk", reason: "危険度が高" }],
  } as const;

  function run(prNumber: number | null, autoReview: typeof REQUESTED | null) {
    return { prNumber, autoReview };
  }

  test("takes the request of the run that created the same pull request", () => {
    expect(
      currentAutoReviewOf("in_review", [run(34, null), run(34, REQUESTED)]),
    ).toBe(REQUESTED);
  });

  test("does not take the request of a run of another pull request", () => {
    expect(
      currentAutoReviewOf("in_review", [run(35, null), run(34, REQUESTED)]),
    ).toBeUndefined();
  });

  test("has no request while the item waits again", () => {
    expect(currentAutoReviewOf("todo", [run(34, REQUESTED)])).toBeUndefined();
  });

  test("has no request when the current run has no pull request", () => {
    expect(
      currentAutoReviewOf("in_review", [run(null, REQUESTED)]),
    ).toBeUndefined();
  });
});
