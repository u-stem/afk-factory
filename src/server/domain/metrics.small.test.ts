import { describe, expect, test } from "bun:test";

import type { ChangeSummary } from "@/server/domain/change-summary";
import type { FindingEntryFacts } from "@/server/domain/finding-fix-status";
import {
  aspectsReadOf,
  computeMetrics,
  computeSeriesMetrics,
  type HandedOffFinding,
  inReviewMs,
  type MetricsInput,
  mustDepthsOf,
  type PullRequestOutcome,
  type ReviewOutcome,
  reviewOutcomeOf,
  type StatusStep,
  toSeriesMetrics,
} from "@/server/domain/metrics";
import type { StartedRun } from "@/server/domain/metrics-failures";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewFlagKind } from "@/server/domain/review-flags";

const HOUR = 60 * 60 * 1000;

const EMPTY: MetricsInput = {
  pullRequests: [],
  startedRuns: [],
  retryCount: 0,
  mergedItemRuns: [],
  reviews: [],
  handedOffFindings: [],
  prePrReviews: { records: [], atPullRequests: [], pairs: [] },
  modelCalls: {
    launches: 0,
    launchesWithRecords: 0,
    models: [],
    byEffort: [],
    totals: {
      models: 0,
      groups: 0,
      requests: 0,
      failures: 0,
      costUsdMicros: null,
    },
  },
  sendBacks: EMPTY_SEND_BACK_INPUT,
  auditAspects: [],
  droppedAspects: [],
  failures: NO_FAILURE_RECORDS,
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
    inReviewMs: 3 * HOUR,
    postMergeCi: null,
    hasLaterDefect: false,
    changeSummary: null,
    riskTier: null,
  };
}

// マージの後の見張りの結果を持つ、マージした PR。
function watched(
  overrides: Partial<Pick<PullRequestOutcome, "postMergeCi">>,
): PullRequestOutcome {
  return { ...merged(), ...overrides };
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
  return {
    result: "succeeded",
    pausedByFactory: false,
    failureKind: null,
    awaitedInput: false,
    ...overrides,
  };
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

  test.each([
    ["an odd count", [1, 3, 2], 2 * HOUR],
    ["an even count", [1, 2, 3, 4], 2.5 * HOUR],
    ["no pull request", [], null],
  ])(
    "takes the median time the pull requests waited in review (%s)",
    (_case, hours, expected) => {
      const pullRequests = hours.map((hour) => ({
        ...merged(),
        inReviewMs: hour * HOUR,
      }));

      expect(computeMetrics({ ...EMPTY, pullRequests }).medianMsInReview).toBe(
        expected,
      );
    },
  );

  test("leaves out a pull request without the time it waited in review", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [{ ...merged(), inReviewMs: null }, merged()],
    });

    expect(metrics.medianMsInReview).toBe(3 * HOUR);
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

function step(id: number, toStatus: string, atHour: number): StatusStep {
  return { id, toStatus, at: atHour * HOUR };
}

describe("computeMetrics after the merge", () => {
  test("rates the merges whose CI failed among the merges whose CI passed or failed", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [
        watched({ postMergeCi: "failed" }),
        watched({ postMergeCi: "passed" }),
        watched({ postMergeCi: "passed" }),
      ],
    });

    expect(metrics.postMergeCiFailures).toEqual({
      numerator: 1,
      denominator: 3,
    });
  });

  test.each([
    ["none", "none"],
    ["not decided yet", null],
  ] as const)(
    "leaves a merge whose CI result is %s out of the CI failure rate",
    (_case, postMergeCi) => {
      const metrics = computeMetrics({
        ...EMPTY,
        pullRequests: [
          watched({ postMergeCi }),
          watched({ postMergeCi: "failed" }),
        ],
      });

      expect(metrics.postMergeCiFailures).toEqual({
        numerator: 1,
        denominator: 1,
      });
    },
  );

  test("leaves a closed pull request out of the CI failure rate", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [
        { ...closed(), postMergeCi: "failed" },
        watched({ postMergeCi: "passed" }),
      ],
    });

    expect(metrics.postMergeCiFailures).toEqual({
      numerator: 0,
      denominator: 1,
    });
  });

  test("has no rates without merges", () => {
    const metrics = computeMetrics(EMPTY);

    expect(metrics.postMergeCiFailures).toEqual({
      numerator: 0,
      denominator: 0,
    });
  });

  test("counts the merges that a bug points at over all the merges", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [{ ...merged(), hasLaterDefect: true }, merged(), merged()],
    });

    expect(metrics.laterDefects).toEqual({ numerator: 1, denominator: 3 });
  });

  test("leaves a closed pull request out of the later defect rate", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [
        { ...closed(), hasLaterDefect: true },
        { ...merged(), hasLaterDefect: true },
      ],
    });

    expect(metrics.laterDefects).toEqual({ numerator: 1, denominator: 1 });
  });

  test("has no later defect rate without merges", () => {
    expect(computeMetrics(EMPTY).laterDefects).toEqual({
      numerator: 0,
      denominator: 0,
    });
  });

  test("does not change the other rates", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [watched({ postMergeCi: "failed" })],
    });

    expect(metrics.mergedUntouched).toEqual({ numerator: 1, denominator: 1 });
  });
});

describe("inReviewMs", () => {
  test("adds up the time from the move to review to the end", () => {
    const history = [
      step(1, "running", 0),
      step(2, "in_review", 1),
      step(3, "done", 4),
    ];

    expect(inReviewMs(history, 2, 3)).toBe(3 * HOUR);
  });

  test("leaves out the time a fix request was running", () => {
    const history = [
      step(1, "in_review", 1),
      step(2, "running", 2),
      step(3, "in_review", 5),
      step(4, "done", 6),
    ];

    expect(inReviewMs(history, 1, 4)).toBe(2 * HOUR);
  });

  test("leaves out the time a fix request was paused", () => {
    const history = [
      step(1, "in_review", 1),
      step(2, "running", 2),
      step(3, "paused", 3),
      step(4, "running", 4),
      step(5, "in_review", 5),
      step(6, "canceled", 7),
    ];

    expect(inReviewMs(history, 1, 6)).toBe(3 * HOUR);
  });

  test("adds nothing for the tail when the pull request ended during a fix", () => {
    const history = [
      step(1, "in_review", 1),
      step(2, "running", 2),
      step(3, "done", 9),
    ];

    expect(inReviewMs(history, 1, 3)).toBe(HOUR);
  });

  test("keeps the rows before the move to review out", () => {
    const history = [
      step(1, "in_review", 0),
      step(2, "canceled", 1),
      step(3, "todo", 2),
      step(4, "in_review", 5),
      step(5, "done", 6),
    ];

    expect(inReviewMs(history, 4, 5)).toBe(HOUR);
  });

  test("keeps the rows after the end out", () => {
    const history = [
      step(1, "in_review", 1),
      step(2, "canceled", 2),
      step(3, "in_review", 3),
      step(4, "done", 9),
    ];

    expect(inReviewMs(history, 1, 2)).toBe(HOUR);
  });

  test("counts rows of the same time in the order of their ids", () => {
    const history = [
      step(1, "in_review", 1),
      step(2, "done", 1),
      step(3, "in_review", 1),
    ];

    expect(inReviewMs(history, 1, 2)).toBe(0);
  });

  test.each([
    ["the move to review is not in the history", 9, 3],
    ["the end is not in the history", 1, 9],
    ["the end comes before the move to review", 3, 1],
  ])("has no time when %s", (_case, fromId, endId) => {
    const history = [
      step(1, "in_review", 1),
      step(2, "running", 2),
      step(3, "done", 3),
    ];

    expect(inReviewMs(history, fromId, endId)).toBeNull();
  });
});

// 指摘の件数を言えるレビュー。
function reviewed(
  findingLabels: ReviewOutcome["findingLabels"],
  overrides: Partial<Omit<ReviewOutcome, "findingLabels">> = {},
): ReviewOutcome {
  return {
    executed: false,
    costUsd: 0,
    activeMs: 0,
    findingLabels,
    mustDepths: (findingLabels ?? []).flatMap((label) =>
      label === "must" ? ["unrecorded"] : [],
    ),
    aspectReading: null,
    changeSummary: null,
    ...overrides,
  };
}

describe("mustDepthsOf", () => {
  const report = (overrides: Partial<ReviewReport>): ReviewReport => ({
    outcome: "reviewed",
    stopReason: null,
    summary: "s",
    findings: (["traced", null] as const).map((depth) => ({
      path: null,
      line: null,
      label: "must",
      depth,
      aspect: null,
      title: "t",
      body: "",
      checked: [],
    })),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "a".repeat(40),
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  });

  test("tells the depth of each must, and unrecorded without one", () => {
    expect(mustDepthsOf(report({}))).toEqual(["traced", "unrecorded"]);
  });

  test("is empty for a report that cannot tell the findings", () => {
    expect(mustDepthsOf(report({ outcome: "stopped" }))).toEqual([]);
  });
});

describe("computeMetrics of the reviews", () => {
  test("has no numbers of the reviews without reviews", () => {
    const { reviews } = computeMetrics(EMPTY);

    expect(reviews).toEqual({
      count: 0,
      executedCount: 0,
      readOnlyCount: 0,
      costUsdPerReview: null,
      costUsdPerExecutedReview: null,
      costUsdPerReadOnlyReview: null,
      activeMsPerReview: null,
      findingCounts: { must: 0, nits: 0, imo: 0, q: 0 },
      mustDepthCounts: { reproduced: 0, traced: 0, guessed: 0, unrecorded: 0 },
      findingTotal: 0,
      withoutFindings: { numerator: 0, denominator: 0 },
      withMust: { numerator: 0, denominator: 0 },
      findingOutcomes: {
        handedOffCount: 0,
        counts: NO_OUTCOMES,
        countsByLabel: {
          must: NO_OUTCOMES,
          nits: NO_OUTCOMES,
          imo: NO_OUTCOMES,
          q: NO_OUTCOMES,
        },
      },
    });
  });

  describe("the split by whether the code was run", () => {
    const SPLIT = [
      reviewed([], { executed: true }),
      reviewed([], { executed: true }),
      reviewed([]),
    ];

    test("counts all the reviews", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: SPLIT });

      expect(reviews.count).toBe(3);
    });

    test("counts the reviews that ran the code", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: SPLIT });

      expect(reviews.executedCount).toBe(2);
    });

    test("counts the reviews that did not run the code", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: SPLIT });

      expect(reviews.readOnlyCount).toBe(1);
    });
  });

  describe("the cost of a review", () => {
    const COSTS = [
      reviewed([], { executed: true, costUsd: 3 }),
      reviewed([], { executed: true, costUsd: 5 }),
      reviewed([], { costUsd: 1 }),
    ];

    test("averages the cost of all the reviews", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: COSTS });

      expect(reviews.costUsdPerReview).toBe(3);
    });

    test("averages the cost of the reviews that ran the code", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: COSTS });

      expect(reviews.costUsdPerExecutedReview).toBe(4);
    });

    test("averages the cost of the reviews that did not run the code", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: COSTS });

      expect(reviews.costUsdPerReadOnlyReview).toBe(1);
    });

    test("has no cost of a group without reviews in it", () => {
      const { reviews } = computeMetrics({
        ...EMPTY,
        reviews: [reviewed([], { executed: true, costUsd: 3 })],
      });

      expect(reviews.costUsdPerReadOnlyReview).toBeNull();
    });
  });

  test("averages the active time of the reviews", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      reviews: [
        reviewed([], { activeMs: 10 * HOUR }),
        reviewed(null, { activeMs: 20 * HOUR }),
      ],
    });

    expect(reviews.activeMsPerReview).toBe(15 * HOUR);
  });

  describe("the findings", () => {
    const FINDINGS = [
      reviewed(["must", "nits", "nits"]),
      reviewed(["q", "must"]),
    ];

    test("counts the findings by label", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: FINDINGS });

      expect(reviews.findingCounts).toEqual({ must: 2, nits: 2, imo: 0, q: 1 });
    });

    test("splits the must findings by how far they were checked", () => {
      const { reviews } = computeMetrics({
        ...EMPTY,
        reviews: [
          reviewed(["must", "must"], { mustDepths: ["reproduced", "guessed"] }),
          reviewed(["must", "q"], { mustDepths: ["guessed"] }),
          reviewed(["must"]),
        ],
      });

      expect(reviews.mustDepthCounts).toEqual({
        reproduced: 1,
        traced: 0,
        guessed: 2,
        unrecorded: 1,
      });
    });

    test("totals the findings", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: FINDINGS });

      expect(reviews.findingTotal).toBe(5);
    });
  });

  describe("the reviews that cannot tell the findings", () => {
    const MIXED = [reviewed(["must"]), reviewed(null), reviewed([])];

    test("still count as reviews", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: MIXED });

      expect(reviews.count).toBe(3);
    });

    test("leave the finding total alone", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: MIXED });

      expect(reviews.findingTotal).toBe(1);
    });

    test("stay out of the share without findings", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: MIXED });

      expect(reviews.withoutFindings).toEqual({ numerator: 1, denominator: 2 });
    });

    test("stay out of the share with a must", () => {
      const { reviews } = computeMetrics({ ...EMPTY, reviews: MIXED });

      expect(reviews.withMust).toEqual({ numerator: 1, denominator: 2 });
    });
  });

  test("counts a review with a must once however many it has", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      reviews: [reviewed(["must", "must", "imo"]), reviewed(["imo"])],
    });

    expect(reviews.withMust).toEqual({ numerator: 1, denominator: 2 });
  });
});

describe("reviewOutcomeOf", () => {
  const BASE: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Looks fine",
    findings: [
      {
        path: null,
        line: null,
        label: "imo",
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      },
      {
        path: "a.ts",
        line: 3,
        label: "must",
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "abc",
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };

  test("takes the aspects that the review read for and those of its findings", () => {
    const report: ReviewReport = {
      ...BASE,
      aspects: ["acceptance", "impact"],
      findings: BASE.findings.map((finding) => ({
        ...finding,
        aspect: "impact",
      })),
    };

    expect(reviewOutcomeOf(report, 0, 0, null).aspectReading).toEqual({
      aspects: ["acceptance", "impact"],
      findings: [
        { aspect: "impact", label: "imo" },
        { aspect: "impact", label: "must" },
      ],
    });
  });

  test.each<[string, Partial<ReviewReport>]>([
    ["has no set form", { unstructured: true }],
    ["was stopped", { outcome: "stopped", stopReason: "s" }],
    ["was cut until no finding was left", { truncated: true, findings: [] }],
  ])("has no aspects to count for a report that %s", (_case, overrides) => {
    expect(
      reviewOutcomeOf(
        { ...BASE, aspects: ["acceptance"], ...overrides },
        0,
        0,
        null,
      ).aspectReading,
    ).toBeNull();
  });

  test("tells the aspects that a report read for", () => {
    expect(aspectsReadOf({ ...BASE, aspects: ["acceptance"] })).toEqual([
      "acceptance",
    ]);
  });

  test.each<[string, Partial<ReviewReport>]>([
    ["has no record of the aspects", { aspects: null }],
    ["cannot tell its findings", { unstructured: true }],
  ])("cannot tell what a report read for that %s", (_case, overrides) => {
    expect(
      aspectsReadOf({ ...BASE, aspects: ["acceptance"], ...overrides }),
    ).toBeNull();
  });

  test("takes the labels of the findings of a report in the form", () => {
    expect(reviewOutcomeOf(BASE, 1.5, 200, null)).toEqual({
      executed: true,
      costUsd: 1.5,
      activeMs: 200,
      findingLabels: ["imo", "must"],
      mustDepths: ["unrecorded"],
      aspectReading: {
        aspects: null,
        findings: [
          { aspect: null, label: "imo" },
          { aspect: null, label: "must" },
        ],
      },
      changeSummary: null,
    });
  });

  test("cannot tell the findings of a report in plain text", () => {
    const outcome = reviewOutcomeOf(
      { ...BASE, unstructured: true },
      0,
      0,
      null,
    );

    expect(outcome.findingLabels).toBeNull();
  });

  test("cannot tell the findings of a review that stopped", () => {
    const outcome = reviewOutcomeOf(
      { ...BASE, outcome: "stopped" },
      0,
      0,
      null,
    );

    expect(outcome.findingLabels).toBeNull();
  });

  test("cannot tell the findings of a cut report that kept none", () => {
    const outcome = reviewOutcomeOf(
      { ...BASE, findings: [], truncated: true },
      0,
      0,
      null,
    );

    expect(outcome.findingLabels).toBeNull();
  });

  test("keeps the labels of a cut report that kept some findings", () => {
    const outcome = reviewOutcomeOf({ ...BASE, truncated: true }, 0, 0, null);

    expect(outcome.findingLabels).toEqual(["imo", "must"]);
  });

  test("takes whether the code was run from the report", () => {
    const outcome = reviewOutcomeOf({ ...BASE, executed: false }, 0, 0, null);

    expect(outcome.executed).toBe(false);
  });
});

const NO_OUTCOMES = {
  fixed: 0,
  declined: 0,
  answered: 0,
  failed: 0,
  fixing: 0,
  undetermined: 0,
};

const AT = new Date("2026-12-12T09:00:00.000Z");

// 修正の実行が、コミットを push して「直した」と答えた中身。
function fixedEntry(
  overrides: Partial<FindingEntryFacts> = {},
): FindingEntryFacts {
  return {
    requestId: "request-1",
    requestedAt: AT,
    request: "started",
    fixRun: { result: "succeeded", pushed: true },
    reply: { kind: "fix", body: "Fixed it." },
    ...overrides,
  };
}

function handedOff(
  entry: FindingEntryFacts,
  overrides: Partial<HandedOffFinding> = {},
): HandedOffFinding {
  return { label: "must", entries: [entry], originExists: true, ...overrides };
}

describe("computeMetrics of the finding outcomes", () => {
  test("counts the handed off findings", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [handedOff(fixedEntry()), handedOff(fixedEntry())],
    });

    expect(reviews.findingOutcomes.handedOffCount).toBe(2);
  });

  test("counts a pushed fix as fixed", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [handedOff(fixedEntry())],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      fixed: 1,
    });
  });

  test("counts a declined reply as declined", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(fixedEntry({ reply: { kind: "decline", body: "No." } })),
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      declined: 1,
    });
  });

  test("counts an answer as answered", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(fixedEntry({ reply: { kind: "answer", body: "Yes." } })),
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      answered: 1,
    });
  });

  test("counts a failed fix run as failed", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(
          fixedEntry({
            fixRun: { result: "failed", pushed: false },
            reply: null,
          }),
        ),
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      failed: 1,
    });
  });

  test("counts a queued request as fixing", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(fixedEntry({ request: "queued", fixRun: null, reply: null })),
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      fixing: 1,
    });
  });

  test("counts a withdrawn request as undetermined", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(
          fixedEntry({ request: "withdrawn", fixRun: null, reply: null }),
        ),
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      undetermined: 1,
    });
  });

  test("counts a fixing finding of a deleted origin as undetermined", () => {
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(
          fixedEntry({ request: "queued", fixRun: null, reply: null }),
          { originExists: false },
        ),
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      undetermined: 1,
    });
  });

  test("counts a finding once, by its newest entry", () => {
    const failed = fixedEntry({
      fixRun: { result: "failed", pushed: false },
      reply: null,
    });
    const carried = fixedEntry({
      requestId: "request-2",
      requestedAt: new Date("2026-12-12T10:00:00.000Z"),
      request: "queued",
      fixRun: null,
      reply: null,
    });
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        { label: "must", entries: [failed, carried], originExists: true },
      ],
    });

    expect(reviews.findingOutcomes.counts).toEqual({
      ...NO_OUTCOMES,
      fixing: 1,
    });
  });

  test("counts the outcomes by label", () => {
    const declined = fixedEntry({ reply: { kind: "decline", body: "No." } });
    const { reviews } = computeMetrics({
      ...EMPTY,
      handedOffFindings: [
        handedOff(fixedEntry(), { label: "must" }),
        handedOff(declined, { label: "nits" }),
        handedOff(declined, { label: "nits" }),
      ],
    });

    expect(reviews.findingOutcomes.countsByLabel).toEqual({
      must: { ...NO_OUTCOMES, fixed: 1 },
      nits: { ...NO_OUTCOMES, declined: 2 },
      imo: NO_OUTCOMES,
      q: NO_OUTCOMES,
    });
  });
});

// 変更の要約。足した行と消した行の合計が `lines` になり、印は種類ごとに1つずつ当たる。
function summary(
  lines: number,
  kinds: readonly ReviewFlagKind[] = [],
): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: lines,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: null,
    flags: kinds.map((kind) => ({ kind, count: 1 })),
  };
}

function summarized(
  pullRequest: PullRequestOutcome,
  lines: number,
  kinds: readonly ReviewFlagKind[] = [],
): PullRequestOutcome {
  return { ...pullRequest, changeSummary: summary(lines, kinds) };
}

describe("computeMetrics by the size of the change", () => {
  test("has every size without pull requests", () => {
    const { bySize } = computeMetrics(EMPTY).byChange.pullRequests;

    expect(Object.keys(bySize)).toEqual([
      "under_50",
      "50_to_199",
      "200_to_499",
      "500_or_more",
      "unrecorded",
    ]);
  });

  test("counts the pull requests of each size, with the unrecorded ones", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized(merged(), 10),
        summarized(merged(), 49),
        summarized(closed(), 50),
        summarized(merged(), 500),
        merged(),
      ],
    }).byChange.pullRequests;

    expect(
      Object.values(bySize).map((group) => group.pullRequestCount),
    ).toEqual([2, 1, 0, 1, 1]);
  });

  test("sums the sizes to the count of the pull requests", () => {
    const { byChange, pullRequestCount } = computeMetrics({
      ...EMPTY,
      pullRequests: [summarized(merged(), 10), merged(), closed()],
    });

    expect(
      Object.values(byChange.pullRequests.bySize).reduce(
        (total, group) => total + group.pullRequestCount,
        0,
      ),
    ).toBe(pullRequestCount);
  });

  test("counts the merged pull requests of a size", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      pullRequests: [summarized(merged(), 10), summarized(closed(), 10)],
    }).byChange.pullRequests;

    expect(bySize.under_50.mergedCount).toBe(1);
  });

  test("counts the untouched merges of a size against the pull requests that ended", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized(merged(0), 10),
        summarized(merged(2), 10),
        summarized(merged(null), 10),
        summarized(closed(), 10),
        summarized(merged(0, 1), 600),
      ],
    }).byChange.pullRequests;

    expect(bySize.under_50.mergedUntouched).toEqual({
      numerator: 1,
      denominator: 3,
    });
  });

  test("counts the later defects of a size against the merges", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized({ ...merged(), hasLaterDefect: true }, 80),
        summarized(merged(), 80),
        summarized(closed(), 80),
      ],
    }).byChange.pullRequests;

    expect(bySize["50_to_199"].laterDefects).toEqual({
      numerator: 1,
      denominator: 2,
    });
  });

  test("adds up the human change requests of a size", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized(merged(0, 2), 10),
        summarized(closed(null, 1), 10),
        summarized(merged(0, 5), 600),
      ],
    }).byChange.pullRequests;

    expect(bySize.under_50.humanChangeRequestTotal).toBe(3);
  });

  test("gives the whole period the same numbers as the sizes put together", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests: [summarized(merged(0), 10)],
    });

    expect(
      metrics.byChange.pullRequests.bySize.under_50.mergedUntouched,
    ).toEqual(metrics.mergedUntouched);
  });
});

describe("computeMetrics by the flags of the change", () => {
  test("splits the pull requests into flagged, unflagged and unrecorded", () => {
    const { byFlag } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized(merged(), 10, ["ci_files"]),
        summarized(merged(), 10, ["ci_files", "migrations"]),
        summarized(merged(), 10),
        merged(),
        merged(),
      ],
    }).byChange.pullRequests;

    expect(
      Object.entries(byFlag).map(([key, group]) => [
        key,
        group.pullRequestCount,
      ]),
    ).toEqual([
      ["flagged", 2],
      ["unflagged", 1],
      ["unrecorded", 2],
    ]);
  });

  test("counts a pull request with several kinds in each of the kinds", () => {
    const { byFlagKind } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized(merged(), 10, ["ci_files", "migrations"]),
        summarized(merged(), 10, ["migrations"]),
      ],
    }).byChange.pullRequests;

    expect([
      byFlagKind.ci_files.pullRequestCount,
      byFlagKind.migrations.pullRequestCount,
    ]).toEqual([1, 2]);
  });

  test("has every kind, also the ones without pull requests", () => {
    const { byFlagKind } = computeMetrics(EMPTY).byChange.pullRequests;

    expect(Object.keys(byFlagKind)).toEqual([
      "agent_instructions",
      "claude_settings",
      "mcp_config",
      "factory_config",
      "test_deleted",
      "test_changed",
      "test_skipped",
      "test_unread",
      "tooling_config",
      "dependencies",
      "deploy_config",
      "infra_config",
      "migrations",
      "protected_paths",
      "ci_files",
      "closing_reference",
      "unread_commits",
    ]);
  });

  test("counts the untouched merges of a kind", () => {
    const { byFlagKind } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        summarized(merged(0), 10, ["dependencies"]),
        summarized(merged(1), 10, ["dependencies"]),
        summarized(merged(0), 10),
      ],
    }).byChange.pullRequests;

    expect(byFlagKind.dependencies.mergedUntouched).toEqual({
      numerator: 1,
      denominator: 2,
    });
  });

  test("leaves the pull requests without a summary out of the kinds", () => {
    const { byFlagKind } = computeMetrics({
      ...EMPTY,
      pullRequests: [merged()],
    }).byChange.pullRequests;

    expect(
      Object.values(byFlagKind).map((group) => group.pullRequestCount),
    ).toEqual(Array.from({ length: 17 }, () => 0));
  });
});

describe("computeMetrics of the reviews by the size of the change", () => {
  test("counts the reviews of each size, with the unrecorded ones", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      reviews: [
        reviewed([], { changeSummary: summary(10) }),
        reviewed([], { changeSummary: summary(300) }),
        reviewed([], { changeSummary: summary(900) }),
        reviewed([]),
      ],
    }).byChange.reviews;

    expect(Object.values(bySize).map((group) => group.count)).toEqual([
      1, 0, 1, 1, 1,
    ]);
  });

  test("averages the cost of the reviews of a size", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      reviews: [
        reviewed([], { costUsd: 1, changeSummary: summary(10) }),
        reviewed([], { costUsd: 3, changeSummary: summary(10) }),
        reviewed([], { costUsd: 9, changeSummary: summary(600) }),
      ],
    }).byChange.reviews;

    expect(bySize.under_50.costUsdPerReview).toBe(2);
  });

  test("has no cost for a size without reviews", () => {
    const { bySize } = computeMetrics(EMPTY).byChange.reviews;

    expect(bySize.under_50.costUsdPerReview).toBeNull();
  });

  test("counts the findings against the reviews that can tell them", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      reviews: [
        reviewed(["must", "imo"], { changeSummary: summary(10) }),
        reviewed([], { changeSummary: summary(10) }),
        reviewed(null, { changeSummary: summary(10) }),
      ],
    }).byChange.reviews;

    expect({
      total: bySize.under_50.findingTotal,
      reviews: bySize.under_50.findingReviewCount,
    }).toEqual({ total: 2, reviews: 2 });
  });

  test("counts the reviews with a must finding of a size", () => {
    const { bySize } = computeMetrics({
      ...EMPTY,
      reviews: [
        reviewed(["must"], { changeSummary: summary(10) }),
        reviewed(["nits"], { changeSummary: summary(10) }),
        reviewed(null, { changeSummary: summary(10) }),
        reviewed(["must"], { changeSummary: summary(600) }),
      ],
    }).byChange.reviews;

    expect(bySize.under_50.withMust).toEqual({ numerator: 1, denominator: 2 });
  });

  test("gives the whole period the same must ratio as the sizes put together", () => {
    const metrics = computeMetrics({
      ...EMPTY,
      reviews: [reviewed(["must"], { changeSummary: summary(10) })],
    });

    expect(metrics.byChange.reviews.bySize.under_50.withMust).toEqual(
      metrics.reviews.withMust,
    );
  });
});

describe("computeMetrics by the aspect", () => {
  const READING = {
    aspects: ["acceptance", "impact"],
    findings: [{ aspect: "impact", label: "must" }],
  } as const;

  test("counts the reviews that can tell their findings, and the audits", () => {
    const { byAspect } = computeMetrics({
      ...EMPTY,
      reviews: [
        reviewed([], { aspectReading: READING }),
        reviewed([], { aspectReading: null }),
      ],
      prePrReviews: {
        ...EMPTY.prePrReviews,
        records: [
          {
            outcome: "reviewed",
            costUsd: 1,
            findingLabels: ["must"],
            mustDepths: ["unrecorded"],
            aspectReading: READING,
          },
          {
            outcome: "reviewed",
            costUsd: 1,
            findingLabels: null,
            mustDepths: [],
            aspectReading: null,
          },
          { outcome: "skipped", reason: "budget_short" },
        ],
      },
      auditAspects: [
        {
          findings: [
            { aspect: "impact", stage: "レビュー" },
            { aspect: null, stage: null },
          ],
          reviews: [["impact"]],
          picked: [],
        },
        { findings: [], reviews: [], picked: [] },
      ],
      droppedAspects: [["impact"]],
    });

    const counts = { reviews: 1, findings: 1, must: 1 };
    expect([
      byAspect.reviews.impact,
      byAspect.prePrReviews.impact,
      byAspect.audits.findings.impact,
      byAspect.audits.findings.unrecorded,
      byAspect.dropped,
    ]).toEqual([
      counts,
      counts,
      1,
      1,
      expect.objectContaining({
        count: 1,
        findings: expect.objectContaining({ impact: 1, ui: 0 }),
      }),
    ]);
  });
});

describe("toSeriesMetrics", () => {
  test("drops the numbers that only the whole period has and keeps the others", () => {
    const metrics = computeMetrics(EMPTY);

    expect(Object.keys(toSeriesMetrics(metrics))).toEqual(
      Object.keys(metrics).filter(
        (key) =>
          key !== "byChange" &&
          key !== "prePrReviews" &&
          key !== "modelCalls" &&
          key !== "sendBacks" &&
          key !== "byAspect" &&
          key !== "stopReasons" &&
          key !== "internalErrorGroups",
      ),
    );
  });
});

describe("computeSeriesMetrics", () => {
  test("gives the numbers of the whole period without the breakdowns", () => {
    const input = {
      ...EMPTY,
      pullRequests: [merged(), closed("intent")],
      reviews: [reviewed(["must"])],
      retryCount: 3,
    };

    expect(computeSeriesMetrics(input)).toEqual(
      toSeriesMetrics(computeMetrics(input)),
    );
  });
});

function risked(
  pullRequest: PullRequestOutcome,
  riskTier: PullRequestOutcome["riskTier"],
): PullRequestOutcome {
  return { ...pullRequest, riskTier };
}

describe("computeMetrics by the risk of the change", () => {
  test("has every group without pull requests, ending with unrecorded", () => {
    const { byRisk } = computeMetrics(EMPTY).byChange.pullRequests;

    expect(Object.keys(byRisk)).toEqual([
      "low",
      "medium",
      "high",
      "unrecorded",
    ]);
  });

  test("counts the pull requests of each tier, with the unrecorded ones", () => {
    const { byRisk } = computeMetrics({
      ...EMPTY,
      pullRequests: [
        risked(merged(), "low"),
        risked(closed(), "low"),
        risked(merged(), "high"),
        merged(),
      ],
    }).byChange.pullRequests;

    expect(
      Object.values(byRisk).map((group) => group.pullRequestCount),
    ).toEqual([2, 0, 1, 1]);
  });

  test("counts the merged pull requests of a tier", () => {
    const { byRisk } = computeMetrics({
      ...EMPTY,
      pullRequests: [risked(merged(), "medium"), risked(closed(), "medium")],
    }).byChange.pullRequests;

    expect(byRisk.medium.mergedCount).toBe(1);
  });

  test("sums the groups to the count of the pull requests", () => {
    const { byChange, pullRequestCount } = computeMetrics({
      ...EMPTY,
      pullRequests: [risked(merged(), "high"), merged(), closed()],
    });

    expect(
      Object.values(byChange.pullRequests.byRisk).reduce(
        (total, group) => total + group.pullRequestCount,
        0,
      ),
    ).toBe(pullRequestCount);
  });
});
