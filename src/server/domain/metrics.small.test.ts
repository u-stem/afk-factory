import { describe, expect, test } from "bun:test";

import {
  computeMetrics,
  type MetricsInput,
  type PullRequestOutcome,
  type StartedRun,
} from "@/server/domain/metrics";

const HOUR = 60 * 60 * 1000;

const EMPTY: MetricsInput = {
  pullRequests: [],
  startedRuns: [],
  retryCount: 0,
  mergedItemRuns: [],
};

function merged(humanCommitCount: number | null = 0): PullRequestOutcome {
  return {
    runId: "run-1",
    workItemId: "item-1",
    outcome: "merged",
    closeReason: null,
    humanCommitCount,
    fixCount: 0,
    createdAt: 0,
    reviewedAt: HOUR,
  };
}

function closed(
  closeReason: PullRequestOutcome["closeReason"] = null,
): PullRequestOutcome {
  return { ...merged(null), outcome: "closed", closeReason };
}

function started(overrides: Partial<StartedRun> = {}): StartedRun {
  return { result: "succeeded", pausedByFactory: false, ...overrides };
}

describe("computeMetrics", () => {
  test("counts the pull requests that were merged or closed", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [merged(), merged(), closed()],
    });

    expect({
      all: metrics.pullRequestCount,
      merged: metrics.mergedCount,
      closed: metrics.closedCount,
    }).toEqual({ all: 3, merged: 2, closed: 1 });
  });

  test("counts the closed pull requests by reason, with the ones not chosen yet", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [
        closed("intent"),
        closed("intent"),
        closed(null),
        merged(),
      ],
    });

    expect(metrics.closeReasonCounts).toEqual({
      intent: 2,
      approach: 0,
      defect: 0,
      too_big: 0,
      other: 0,
      unset: 1,
    });
  });

  test.each([
    [
      "a merge without human commits",
      [merged(0)],
      { numerator: 1, denominator: 1 },
    ],
    [
      "a merge with a human commit",
      [merged(1)],
      { numerator: 0, denominator: 1 },
    ],
    [
      "a closed pull request",
      [merged(0), closed()],
      { numerator: 1, denominator: 2 },
    ],
    [
      "an uncounted merge",
      [merged(null), merged(0)],
      { numerator: 1, denominator: 1 },
    ],
    ["nothing", [], { numerator: 0, denominator: 0 }],
  ])(
    "rates the merges without human commits among the ended pull requests (%s)",
    (_case, pullRequests, expected) => {
      expect(
        computeMetrics({ ...EMPTY, pullRequests }).mergedWithoutHumanCommits,
      ).toEqual(expected);
    },
  );

  test("adds up the human commits of the counted merges", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [merged(2), merged(1), merged(null), closed()],
    });

    expect({
      total: metrics.humanCommitTotal,
      uncounted: metrics.uncountedMergeCount,
    }).toEqual({ total: 3, uncounted: 1 });
  });

  test.each([
    ["two pull requests", [1, 2], 1.5],
    ["no pull request", [], null],
  ])(
    "averages the fixes of the pull requests (%s)",
    (_case, fixes, expected) => {
      const pullRequests = fixes.map((fixCount) => ({ ...merged(), fixCount }));

      expect(computeMetrics({ ...EMPTY, pullRequests }).averageFixCount).toBe(
        expected,
      );
    },
  );

  test("rates the runs that failed or that the factory paused", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      startedRuns: [
        started({ result: "failed" }),
        started({ pausedByFactory: true }),
        started(),
        started({ result: "running" }),
      ],
    });

    expect(metrics.stoppedRuns).toEqual({ numerator: 2, denominator: 4 });
  });

  test("passes on the number of retries", () => {
    expect(computeMetrics({ ...EMPTY, retryCount: 3 }).retryCount).toBe(3);
  });

  test.each([
    ["an odd count", [1, 3, 2], 2 * HOUR],
    ["an even count", [1, 2, 3, 4], 2.5 * HOUR],
    ["no pull request", [], null],
  ])(
    "takes the median time from registration to the pull request (%s)",
    (_case, hours, expected) => {
      const pullRequests = hours.map((hour) => ({
        ...merged(),
        reviewedAt: hour * HOUR,
      }));

      expect(
        computeMetrics({ ...EMPTY, pullRequests }).medianMsToPullRequest,
      ).toBe(expected);
    },
  );

  test("leaves out a pull request without the time it moved to review", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [{ ...merged(), reviewedAt: null }, merged()],
    });

    expect(metrics.medianMsToPullRequest).toBe(HOUR);
  });

  test("shares the cost and the active time of the merged items among the merges", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [merged(), merged(), closed()],
      mergedItemRuns: [
        { costUsd: 1, activeMs: 10 * HOUR },
        { costUsd: 2, activeMs: 20 * HOUR },
      ],
    });

    expect({
      cost: metrics.costUsdPerMerge,
      active: metrics.activeMsPerMerge,
    }).toEqual({ cost: 1.5, active: 15 * HOUR });
  });

  test("has no cost per merge without merges", () => {
    const metrics = computeMetrics({ ...EMPTY, pullRequests: [closed()] });

    expect({
      cost: metrics.costUsdPerMerge,
      active: metrics.activeMsPerMerge,
    }).toEqual({ cost: null, active: null });
  });
});
