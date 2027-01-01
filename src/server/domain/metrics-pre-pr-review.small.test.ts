import { describe, expect, test } from "bun:test";

import {
  aspectsReadBeforePullRequest,
  computeMetrics,
  type MetricsInput,
  type PrePrReviewPair,
  type PrePrReviewRecord,
  prePrReviewRecordOf,
  type PullRequestOutcome,
} from "@/server/domain/metrics";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs.test-support";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewAspect } from "@/server/domain/review-aspect";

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
  spending: [],
  failures: NO_FAILURE_RECORDS,
  internalErrorCounts: [],
};

function reviewedRecord(
  findingLabels: Extract<
    PrePrReviewRecord,
    { outcome: "reviewed" }
  >["findingLabels"],
  costUsd = 0,
): PrePrReviewRecord {
  return {
    outcome: "reviewed",
    costUsd,
    findingLabels,
    mustDepths: (findingLabels ?? []).flatMap((label) =>
      label === "must" ? ["unrecorded"] : [],
    ),
    aspectReading: null,
  };
}

function pullRequest(
  runId: string,
  overrides: Partial<PullRequestOutcome> = {},
): PullRequestOutcome {
  return {
    runId,
    workItemId: `item-${runId}`,
    outcome: "merged",
    closeReason: null,
    humanCommitCount: 0,
    humanChangeRequestCount: 0,
    findingRevisionCount: 0,
    humanInputCount: 0,
    fixCount: 0,
    createdAt: 0,
    reviewedAt: null,
    inReviewMs: null,
    postMergeCi: null,
    hasLaterDefect: false,
    changeSummary: null,
    ...overrides,
  };
}

function withRecords(records: readonly PrePrReviewRecord[]): MetricsInput {
  return { ...EMPTY, prePrReviews: { ...EMPTY.prePrReviews, records } };
}

function withPairs(pairs: readonly PrePrReviewPair[]): MetricsInput {
  return { ...EMPTY, prePrReviews: { ...EMPTY.prePrReviews, pairs } };
}

describe("computeMetrics of the pre-PR reviews", () => {
  test("has no numbers without records", () => {
    expect(computeMetrics(EMPTY).prePrReviews).toEqual({
      outcomeCounts: { reviewed: 0, failed: 0, skipped: 0 },
      failureReasonCounts: {
        diff_unreadable: 0,
        budget_cap: 0,
        time_cap: 0,
        run_budget: 0,
        run_time: 0,
        run_limit: 0,
        extension_mismatch: 0,
        agent_error: 0,
        no_report: 0,
        unreadable_record: 0,
      },
      skipReasonCounts: { empty_diff: 0, budget_short: 0, time_short: 0 },
      costUsdPerReview: null,
      findingCounts: { must: 0, nits: 0, imo: 0, q: 0 },
      mustDepthCounts: { reproduced: 0, traced: 0, guessed: 0, unrecorded: 0 },
      findingTotal: 0,
      withoutFindings: { numerator: 0, denominator: 0 },
      withMust: { numerator: 0, denominator: 0 },
      byResult: {
        with_must: expect.objectContaining({ pullRequestCount: 0 }),
        without_must: expect.objectContaining({ pullRequestCount: 0 }),
        not_reviewed: expect.objectContaining({ pullRequestCount: 0 }),
      },
      agreement: {
        pairCount: 0,
        bothMust: 0,
        preOnlyMust: 0,
        postOnlyMust: 0,
        neitherMust: 0,
      },
    });
  });

  test("counts the records by outcome", () => {
    const { outcomeCounts } = computeMetrics(
      withRecords([
        reviewedRecord([]),
        reviewedRecord(["must"]),
        { outcome: "failed", reason: "no_report" },
        { outcome: "skipped", reason: "empty_diff" },
        { outcome: "skipped", reason: "time_short" },
      ]),
    ).prePrReviews;

    expect(outcomeCounts).toEqual({ reviewed: 2, failed: 1, skipped: 2 });
  });

  test("counts the failures by reason", () => {
    const { failureReasonCounts } = computeMetrics(
      withRecords([
        { outcome: "failed", reason: "budget_cap" },
        { outcome: "failed", reason: "budget_cap" },
        { outcome: "failed", reason: "unreadable_record" },
        { outcome: "skipped", reason: "empty_diff" },
      ]),
    ).prePrReviews;

    expect(failureReasonCounts).toMatchObject({
      budget_cap: 2,
      unreadable_record: 1,
      no_report: 0,
    });
  });

  test("counts the skips by reason", () => {
    const { skipReasonCounts } = computeMetrics(
      withRecords([
        { outcome: "skipped", reason: "empty_diff" },
        { outcome: "skipped", reason: "empty_diff" },
        { outcome: "skipped", reason: "budget_short" },
        { outcome: "failed", reason: "no_report" },
      ]),
    ).prePrReviews;

    expect(skipReasonCounts).toEqual({
      empty_diff: 2,
      budget_short: 1,
      time_short: 0,
    });
  });

  test("averages the cost over the reviews that reviewed", () => {
    const { costUsdPerReview } = computeMetrics(
      withRecords([
        reviewedRecord([], 0.5),
        reviewedRecord([], 1.5),
        { outcome: "failed", reason: "run_limit" },
      ]),
    ).prePrReviews;

    expect(costUsdPerReview).toBe(1);
  });

  test("counts the findings by label over the reviews that can tell", () => {
    const { findingCounts } = computeMetrics(
      withRecords([
        reviewedRecord(["must", "nits", "nits"]),
        reviewedRecord(["q"]),
        reviewedRecord(null),
      ]),
    ).prePrReviews;

    expect(findingCounts).toEqual({ must: 1, nits: 2, imo: 0, q: 1 });
  });

  test("leaves a review that cannot tell its findings out of the two ratios", () => {
    const { withMust, withoutFindings } = computeMetrics(
      withRecords([
        reviewedRecord(["must"]),
        reviewedRecord([]),
        reviewedRecord(["imo"]),
        reviewedRecord(null),
      ]),
    ).prePrReviews;

    expect({ withMust, withoutFindings }).toEqual({
      withMust: { numerator: 1, denominator: 3 },
      withoutFindings: { numerator: 1, denominator: 3 },
    });
  });

  test("counts a review that cannot tell its findings in the cost", () => {
    const { costUsdPerReview } = computeMetrics(
      withRecords([reviewedRecord(null, 2)]),
    ).prePrReviews;

    expect(costUsdPerReview).toBe(2);
  });
});

describe("computeMetrics of the pull requests by the pre-PR review", () => {
  function byResult(
    pullRequests: readonly PullRequestOutcome[],
    atPullRequests: MetricsInput["prePrReviews"]["atPullRequests"],
  ) {
    return computeMetrics({
      ...EMPTY,
      pullRequests,
      prePrReviews: { ...EMPTY.prePrReviews, atPullRequests },
    }).prePrReviews.byResult;
  }

  test("puts a pull request whose review saw a must in with_must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [{ runId: "a", record: reviewedRecord(["must", "nits"]) }],
    );

    expect(groups.with_must.pullRequestCount).toBe(1);
  });

  test("puts a pull request whose review saw no must in without_must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [{ runId: "a", record: reviewedRecord(["nits"]) }],
    );

    expect(groups.without_must.pullRequestCount).toBe(1);
  });

  test("puts a review that found nothing in without_must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [{ runId: "a", record: reviewedRecord([]) }],
    );

    expect(groups.without_must.pullRequestCount).toBe(1);
  });

  test.each([
    ["no record", []],
    ["a failed review", [{ runId: "a", record: failed() }]],
    ["a skipped review", [{ runId: "a", record: skipped() }]],
    ["a review that cannot tell its findings", [reviewedAt("a", null)]],
  ])("puts a pull request with %s in not_reviewed", (_name, records) => {
    const groups = byResult([pullRequest("a")], records);

    expect(groups.not_reviewed.pullRequestCount).toBe(1);
  });

  test("puts a pull request in with_must when an earlier review of the run saw a must", () => {
    // 指摘を直した後に、もう一度レビューした実行。最後のレビューは `must` を見ていない。
    const groups = byResult(
      [pullRequest("a")],
      [reviewedAt("a", ["must"]), reviewedAt("a", ["nits"])],
    );

    expect(groups.with_must.pullRequestCount).toBe(1);
  });

  test("puts a pull request in without_must when no review of the run saw a must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [reviewedAt("a", ["imo"]), reviewedAt("a", [])],
    );

    expect(groups.without_must.pullRequestCount).toBe(1);
  });

  test("takes no labels from an earlier record that did not review", () => {
    const groups = byResult(
      [pullRequest("a")],
      [{ runId: "a", record: skipped() }, reviewedAt("a", ["nits"])],
    );

    expect(groups.without_must.pullRequestCount).toBe(1);
  });

  test("puts a pull request in not_reviewed when an earlier review cannot tell its findings and none saw a must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [reviewedAt("a", null), reviewedAt("a", ["nits"])],
    );

    expect(groups.not_reviewed.pullRequestCount).toBe(1);
  });

  test("puts a pull request in not_reviewed when an earlier record cannot be read and none saw a must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [
        {
          runId: "a",
          record: { outcome: "failed", reason: "unreadable_record" },
        },
        reviewedAt("a", ["nits"]),
      ],
    );

    expect(groups.not_reviewed.pullRequestCount).toBe(1);
  });

  test("puts a pull request in with_must when an earlier review cannot tell its findings but another saw a must", () => {
    const groups = byResult(
      [pullRequest("a")],
      [reviewedAt("a", ["must"]), reviewedAt("a", null), reviewedAt("a", [])],
    );

    expect(groups.with_must.pullRequestCount).toBe(1);
  });

  test.each([
    ["was skipped", skipped()],
    ["failed", failed()],
  ])(
    "puts a pull request in not_reviewed when the last review of the run %s",
    (_name, last) => {
      const groups = byResult(
        [pullRequest("a")],
        [reviewedAt("a", ["must"]), { runId: "a", record: last }],
      );

      expect(groups.not_reviewed.pullRequestCount).toBe(1);
    },
  );

  test("keeps the three groups adding up to the pull requests", () => {
    const groups = byResult(
      [pullRequest("a"), pullRequest("b"), pullRequest("c")],
      [
        reviewedAt("a", ["must"]),
        reviewedAt("b", []),
        { runId: "other", record: reviewedRecord(["must"]) },
      ],
    );

    expect([
      groups.with_must.pullRequestCount,
      groups.without_must.pullRequestCount,
      groups.not_reviewed.pullRequestCount,
    ]).toEqual([1, 1, 1]);
  });

  test("counts each group by the rules of the whole period", () => {
    const groups = byResult(
      [
        pullRequest("a", { humanChangeRequestCount: 2 }),
        pullRequest("b", { humanCommitCount: 1 }),
        pullRequest("c", { outcome: "closed", humanCommitCount: null }),
      ],
      [
        reviewedAt("a", ["must"]),
        reviewedAt("b", ["must"]),
        reviewedAt("c", ["must"]),
      ],
    );

    expect(groups.with_must).toEqual({
      pullRequestCount: 3,
      mergedCount: 2,
      mergedUntouched: { numerator: 0, denominator: 3 },
      laterDefects: { numerator: 0, denominator: 2 },
      humanChangeRequestTotal: 2,
    });
  });

  test("gives the whole period the same pull requests as the groups put together", () => {
    const pullRequests = [pullRequest("a"), pullRequest("b")];
    const metrics = computeMetrics({
      ...EMPTY,
      pullRequests,
      prePrReviews: {
        ...EMPTY.prePrReviews,
        atPullRequests: [reviewedAt("a", ["must"])],
      },
    });

    expect(
      Object.values(metrics.prePrReviews.byResult).reduce(
        (total, group) => total + group.pullRequestCount,
        0,
      ),
    ).toBe(metrics.pullRequestCount);
  });
});

function failed(): PrePrReviewRecord {
  return { outcome: "failed", reason: "agent_error" };
}

function skipped(): PrePrReviewRecord {
  return { outcome: "skipped", reason: "empty_diff" };
}

function reviewedAt(
  runId: string,
  findingLabels: Extract<
    PrePrReviewRecord,
    { outcome: "reviewed" }
  >["findingLabels"],
) {
  return { runId, record: reviewedRecord(findingLabels) };
}

describe("computeMetrics of the agreement of the two reviews", () => {
  test("counts the four cells of the must in the pre-PR and the post-PR review", () => {
    const { agreement } = computeMetrics(
      withPairs([
        { pre: ["must"], post: ["must", "nits"] },
        { pre: ["must"], post: ["imo"] },
        { pre: ["nits"], post: ["must"] },
        { pre: ["nits"], post: ["must"] },
        { pre: [], post: [] },
      ]),
    ).prePrReviews;

    expect(agreement).toEqual({
      pairCount: 5,
      bothMust: 1,
      preOnlyMust: 1,
      postOnlyMust: 2,
      neitherMust: 1,
    });
  });

  test("leaves a pair out when the post-PR review cannot tell its findings", () => {
    const { agreement } = computeMetrics(
      withPairs([
        { pre: ["must"], post: null },
        { pre: [], post: [] },
      ]),
    ).prePrReviews;

    expect(agreement.pairCount).toBe(1);
  });

  test("leaves a pair out when the pre-PR review cannot tell its findings", () => {
    const { agreement } = computeMetrics(
      withPairs([{ pre: null, post: ["must"] }]),
    ).prePrReviews;

    expect(agreement.pairCount).toBe(0);
  });

  test("keeps the four cells adding up to the pair count", () => {
    const { agreement } = computeMetrics(
      withPairs([
        { pre: ["must"], post: [] },
        { pre: [], post: ["must"] },
        { pre: ["must"], post: ["must"] },
        { pre: [], post: [] },
        { pre: null, post: [] },
      ]),
    ).prePrReviews;

    expect(
      agreement.bothMust +
        agreement.preOnlyMust +
        agreement.postOnlyMust +
        agreement.neitherMust,
    ).toBe(agreement.pairCount);
  });
});

function report(overrides: Partial<ReviewReport>): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "head",
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

const BASE = {
  runId: "run-1",
  headSha: "head",
  costUsd: 0.4,
  activeMs: 1000,
  outsideReadCount: 0,
  forcedReason: null,
  createdAt: new Date(0),
} as const;

describe("aspectsReadBeforePullRequest", () => {
  test.each<
    [string, PrePrReviewRecord, readonly ReviewAspect[] | null | undefined]
  >([
    [
      "the aspects of a review",
      {
        outcome: "reviewed",
        costUsd: 0,
        findingLabels: [],
        mustDepths: [],
        aspectReading: { aspects: ["acceptance"], findings: [] },
      },
      ["acceptance"],
    ],
    [
      "no answer for a review that cannot tell its findings",
      reviewedRecord(null),
      null,
    ],
    [
      "no answer for a record that cannot be read",
      { outcome: "failed", reason: "unreadable_record" },
      null,
    ],
    [
      "no answer for a review that did not finish",
      { outcome: "failed", reason: "time_cap" },
      null,
    ],
    [
      "nothing for a review that was skipped",
      { outcome: "skipped", reason: "empty_diff" },
      undefined,
    ],
  ])("gives %s", (_case, record, aspects) => {
    expect(aspectsReadBeforePullRequest(record)).toEqual(aspects);
  });
});

describe("prePrReviewRecordOf", () => {
  test("takes the labels of a report that can tell its findings", () => {
    const review: PrePrReview = {
      ...BASE,
      outcome: "reviewed",
      reason: null,
      report: report({
        aspects: ["acceptance", "ui"],
        findings: [
          {
            label: "must",
            depth: null,
            aspect: "ui",
            title: "t",
            body: "b",
            checked: [],
            path: null,
            line: null,
          },
        ],
      }),
    };

    expect(prePrReviewRecordOf(review)).toEqual({
      outcome: "reviewed",
      costUsd: 0.4,
      findingLabels: ["must"],
      mustDepths: ["unrecorded"],
      aspectReading: {
        aspects: ["acceptance", "ui"],
        findings: [{ aspect: "ui", label: "must" }],
      },
    });
  });

  test("cannot tell the findings of a report that ended without finishing", () => {
    const review: PrePrReview = {
      ...BASE,
      outcome: "reviewed",
      reason: null,
      report: report({ outcome: "stopped" }),
    };

    expect(prePrReviewRecordOf(review)).toMatchObject({ findingLabels: null });
  });

  test("keeps the reason of a failure", () => {
    const review: PrePrReview = {
      ...BASE,
      outcome: "failed",
      reason: "time_cap",
      report: null,
    };

    expect(prePrReviewRecordOf(review)).toEqual({
      outcome: "failed",
      reason: "time_cap",
    });
  });

  test("keeps the reason of a skip", () => {
    const review: PrePrReview = {
      ...BASE,
      outcome: "skipped",
      reason: "budget_short",
      report: null,
    };

    expect(prePrReviewRecordOf(review)).toEqual({
      outcome: "skipped",
      reason: "budget_short",
    });
  });
});
