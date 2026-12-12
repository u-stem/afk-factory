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

function merged(
  humanCommitCount: number | null = 0,
  humanChangeRequestCount = 0,
  humanInputCount = 0,
): PullRequestOutcome {
  return {
    runId: "run-1",
    workItemId: "item-1",
    outcome: "merged",
    closeReason: null,
    humanCommitCount,
    humanChangeRequestCount,
    findingRevisionCount: 0,
    humanInputCount,
    fixCount: 0,
    createdAt: 0,
    reviewedAt: HOUR,
  };
}

function closed(
  closeReason: PullRequestOutcome["closeReason"] = null,
  humanChangeRequestCount = 0,
  humanInputCount = 0,
): PullRequestOutcome {
  return {
    ...merged(null, humanChangeRequestCount, humanInputCount),
    outcome: "closed",
    closeReason,
  };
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

  test.each([
    [
      "a merge without human commits and requests",
      [merged(0, 0)],
      { numerator: 1, denominator: 1 },
    ],
    [
      "a merge with a human change request",
      [merged(0, 1)],
      { numerator: 0, denominator: 1 },
    ],
    [
      "a merge with a human commit",
      [merged(1, 0)],
      { numerator: 0, denominator: 1 },
    ],
    ["a merge with both", [merged(2, 3)], { numerator: 0, denominator: 1 }],
    [
      "a merge that went on after a person gave input",
      [merged(0, 0, 1)],
      { numerator: 0, denominator: 1 },
    ],
    [
      "a closed pull request that went on after input",
      [merged(0, 0), closed(null, 0, 2)],
      { numerator: 1, denominator: 2 },
    ],
    [
      "a closed pull request",
      [merged(0, 0), closed()],
      { numerator: 1, denominator: 2 },
    ],
    [
      "a closed pull request with a human change request",
      [merged(0, 0), closed(null, 2)],
      { numerator: 1, denominator: 2 },
    ],
    [
      "an uncounted merge",
      [merged(null, 0), merged(0, 0)],
      { numerator: 1, denominator: 1 },
    ],
    ["nothing", [], { numerator: 0, denominator: 0 }],
  ])(
    "rates the merges with no human commit and no human change request among the ended pull requests (%s)",
    (_case, pullRequests, expected) => {
      expect(
        computeMetrics({ ...EMPTY, pullRequests }).mergedUntouched,
      ).toEqual(expected);
    },
  );

  test("keeps the rate without human commits whatever the input is", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [merged(0, 0, 3), merged(1, 0, 0)],
    });

    expect(metrics.mergedWithoutHumanCommits).toEqual({
      numerator: 1,
      denominator: 2,
    });
  });

  test.each([
    ["no pull request", [], 0],
    [
      "merges and closed pull requests",
      [merged(0, 0, 2), closed(null, 0, 1)],
      3,
    ],
    ["an uncounted merge", [merged(null, 0, 2), merged(0, 0, 1)], 3],
    ["pull requests without input", [merged(), closed()], 0],
  ])(
    "adds up the times a person gave input to the ended pull requests (%s)",
    (_case, pullRequests, expected) => {
      expect(computeMetrics({ ...EMPTY, pullRequests }).humanInputTotal).toBe(
        expected,
      );
    },
  );

  test("keeps the rate without human commits whatever the change requests are", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [merged(0, 2), merged(1, 0)],
    });

    expect(metrics.mergedWithoutHumanCommits).toEqual({
      numerator: 1,
      denominator: 2,
    });
  });

  test.each([
    ["no pull request", [], 0],
    ["merges and closed pull requests", [merged(0, 2), closed(null, 1)], 3],
    ["an uncounted merge", [merged(null, 2), merged(0, 1)], 3],
    ["pull requests without requests", [merged(), closed()], 0],
  ])(
    "adds up the human change requests of the ended pull requests (%s)",
    (_case, pullRequests, expected) => {
      expect(
        computeMetrics({ ...EMPTY, pullRequests }).humanChangeRequestTotal,
      ).toBe(expected);
    },
  );

  test("adds up the revisions of review findings of the ended pull requests apart from the human ones", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [
        { ...merged(0, 0), findingRevisionCount: 2 },
        { ...closed(null, 1), findingRevisionCount: 1 },
      ],
    });

    expect([
      metrics.findingRevisionTotal,
      metrics.humanChangeRequestTotal,
    ]).toEqual([3, 1]);
  });

  test("keeps a merge that only revised review findings among the merges that no human touched", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [{ ...merged(0, 0), findingRevisionCount: 2 }],
    });

    expect(metrics.mergedUntouched).toEqual({ numerator: 1, denominator: 1 });
  });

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
