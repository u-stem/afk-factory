import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

type PullRequestGroup =
  Metrics["byChange"]["pullRequests"]["bySize"]["under_50"];
type ReviewGroup = Metrics["byChange"]["reviews"]["bySize"]["under_50"];

const NO_PULL_REQUESTS: PullRequestGroup = {
  pullRequestCount: 0,
  mergedCount: 0,
  mergedUntouched: { numerator: 0, denominator: 0 },
  laterDefects: { numerator: 0, denominator: 0 },
  humanChangeRequestTotal: 0,
};

const NO_REVIEWS: ReviewGroup = {
  count: 0,
  costUsdPerReview: null,
  findingTotal: 0,
  findingReviewCount: 0,
  withMust: { numerator: 0, denominator: 0 },
};

/** 区分1つの PR の数字の見本。何も数えていない形から、決めたいものだけを替える。 */
export function pullRequestGroup(
  overrides: Partial<PullRequestGroup> = {},
): PullRequestGroup {
  return { ...NO_PULL_REQUESTS, ...overrides };
}

/** 区分1つのレビューの数字の見本。何も数えていない形から、決めたいものだけを替える。 */
export function reviewGroup(overrides: Partial<ReviewGroup> = {}): ReviewGroup {
  return { ...NO_REVIEWS, ...overrides };
}

// 既定は、何も数えない区分にする。変更を分けて見比べる表と、「概要」の要点の試験だけが、`byChange` を指定する。
const NO_BREAKDOWN: Metrics["byChange"] = {
  pullRequests: {
    bySize: {
      under_50: NO_PULL_REQUESTS,
      "50_to_199": NO_PULL_REQUESTS,
      "200_to_499": NO_PULL_REQUESTS,
      "500_or_more": NO_PULL_REQUESTS,
      unrecorded: NO_PULL_REQUESTS,
    },
    byFlag: {
      flagged: NO_PULL_REQUESTS,
      unflagged: NO_PULL_REQUESTS,
      unrecorded: NO_PULL_REQUESTS,
    },
    byFlagKind: {
      agent_instructions: NO_PULL_REQUESTS,
      claude_settings: NO_PULL_REQUESTS,
      mcp_config: NO_PULL_REQUESTS,
      implicit_commands: NO_PULL_REQUESTS,
      factory_config: NO_PULL_REQUESTS,
      test_deleted: NO_PULL_REQUESTS,
      test_skipped: NO_PULL_REQUESTS,
      test_unread: NO_PULL_REQUESTS,
      hidden_characters: NO_PULL_REQUESTS,
      contents_unread: NO_PULL_REQUESTS,
      tooling_config: NO_PULL_REQUESTS,
      dependencies: NO_PULL_REQUESTS,
      deploy_config: NO_PULL_REQUESTS,
      infra_config: NO_PULL_REQUESTS,
      migrations: NO_PULL_REQUESTS,
      protected_paths: NO_PULL_REQUESTS,
      ci_files: NO_PULL_REQUESTS,
      closing_reference: NO_PULL_REQUESTS,
      unread_commits: NO_PULL_REQUESTS,
    },
  },
  reviews: {
    bySize: {
      under_50: NO_REVIEWS,
      "50_to_199": NO_REVIEWS,
      "200_to_499": NO_REVIEWS,
      "500_or_more": NO_REVIEWS,
      unrecorded: NO_REVIEWS,
    },
  },
};

type PrePrReviews = Metrics["prePrReviews"];

// 既定は、PR 前のレビューを1件も記録していない期間にする。
const NO_PRE_PR_REVIEWS: PrePrReviews = {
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
    with_must: NO_PULL_REQUESTS,
    without_must: NO_PULL_REQUESTS,
    not_reviewed: NO_PULL_REQUESTS,
  },
  agreement: {
    pairCount: 0,
    bothMust: 0,
    preOnlyMust: 0,
    postOnlyMust: 0,
    neitherMust: 0,
  },
};

/** PR 前のレビューの数字の見本。何も数えていない形から、決めたいものだけを替える。 */
export function prePrReviewMetrics(
  overrides: Partial<PrePrReviews> = {},
): PrePrReviews {
  return { ...NO_PRE_PR_REVIEWS, ...overrides };
}

type ModelCalls = Metrics["modelCalls"];

/** 起動も記録もない、モデルごとの呼び出しの見本。 */
const NO_MODEL_CALLS: ModelCalls = {
  launches: 0,
  launchesWithRecords: 0,
  models: [],
  others: null,
  byEffort: { rows: [], others: null },
};

/** モデルごとの呼び出しの見本。3つのモデルと、名前のない行と、effort の記録がない行を持ち、記録が届いていない起動がある。 */
const SOME_MODEL_CALLS: ModelCalls = {
  launches: 39,
  launchesWithRecords: 34,
  models: [
    { model: "claude-opus-4-8", requests: 120, failures: 3, costUsd: 18.4 },
    { model: "claude-sonnet-4-6", requests: 310, failures: 0, costUsd: 6.25 },
    { model: "claude-haiku-4-5", requests: 80, failures: 0, costUsd: null },
    { model: null, requests: 2, failures: 0, costUsd: 0 },
  ],
  others: null,
  byEffort: {
    rows: [
      {
        model: "claude-opus-4-8",
        effort: "high",
        requests: 80,
        failures: 2,
        costUsd: 12.5,
      },
      {
        model: "claude-sonnet-4-6",
        effort: "medium",
        requests: 310,
        failures: 0,
        costUsd: 6.25,
      },
      {
        model: "claude-opus-4-8",
        effort: "medium",
        requests: 30,
        failures: 1,
        costUsd: 4.1,
      },
      {
        model: "claude-opus-4-8",
        effort: null,
        requests: 10,
        failures: 0,
        costUsd: 1.8,
      },
      {
        model: "claude-haiku-4-5",
        effort: null,
        requests: 80,
        failures: 0,
        costUsd: null,
      },
      { model: null, effort: null, requests: 2, failures: 0, costUsd: 0 },
    ],
    others: null,
  },
};

/** モデルごとの呼び出しの数字の見本。何も数えていない形から、決めたいものだけを替える。 */
export function modelCallMetrics(
  overrides: Partial<ModelCalls> = {},
): ModelCalls {
  return { ...NO_MODEL_CALLS, ...overrides };
}

// 観点ごとに何も数えていない形。
const NO_ASPECT_COUNTS = {
  acceptance: { reviews: 0, findings: 0, must: 0 },
  impact: { reviews: 0, findings: 0, must: 0 },
  design: { reviews: 0, findings: 0, must: 0 },
  ui: { reviews: 0, findings: 0, must: 0 },
  security: { reviews: 0, findings: 0, must: 0 },
  migration: { reviews: 0, findings: 0, must: 0 },
  interface: { reviews: 0, findings: 0, must: 0 },
  operation: { reviews: 0, findings: 0, must: 0 },
  unrecorded: { reviews: 0, findings: 0, must: 0 },
} as const satisfies Metrics["byAspect"]["reviews"];

const NO_COVERAGE = {
  asked: { pullRequests: 0, findings: 0, missed: 0 },
  notAsked: { pullRequests: 0, findings: 0 },
  unknown: { pullRequests: 0, findings: 0 },
} as const satisfies Metrics["byAspect"]["audits"]["coverage"]["ui"];

const NO_ASPECTS: Metrics["byAspect"] = {
  prePrReviews: NO_ASPECT_COUNTS,
  dropped: {
    count: 0,
    findings: {
      acceptance: 0,
      impact: 0,
      design: 0,
      ui: 0,
      security: 0,
      migration: 0,
      interface: 0,
      operation: 0,
      unrecorded: 0,
    },
  },
  reviews: NO_ASPECT_COUNTS,
  audits: {
    count: 0,
    findings: {
      acceptance: 0,
      impact: 0,
      design: 0,
      ui: 0,
      security: 0,
      migration: 0,
      interface: 0,
      operation: 0,
      none: 0,
      unrecorded: 0,
    },
    coverage: {
      acceptance: NO_COVERAGE,
      impact: NO_COVERAGE,
      design: NO_COVERAGE,
      ui: NO_COVERAGE,
      security: NO_COVERAGE,
      migration: NO_COVERAGE,
      interface: NO_COVERAGE,
      operation: NO_COVERAGE,
    },
  },
};

// 差し戻しを数えていない形。
const NO_SEND_BACKS: Metrics["sendBacks"] = {
  gateRedos: {
    requirements_gate_to_requirements: { count: 0, gateArrivals: 0 },
    design_gate_to_design: { count: 0, gateArrivals: 0 },
    design_gate_to_requirements: { count: 0, gateArrivals: 0 },
  },
  changeRequests: {
    count: 0,
    byKind: {
      screen: 0,
      conflict: 0,
      auto_conflict: 0,
      auto_ci: 0,
      review_comment: 0,
      review: 0,
      issue_comment: 0,
      review_finding: 0,
      delegated: 0,
      delegated_conflict: 0,
    },
    pullRequests: 0,
  },
  pullRequestRedos: {
    count: 0,
    byCloseReason: {
      intent: 0,
      approach: 0,
      defect: 0,
      too_big: 0,
      other: 0,
      unset: 0,
    },
    pullRequests: 0,
  },
};

/**
 * 修正依頼だけを数えた、差し戻しの数字の見本。
 *
 * @param byKind 種別ごとの依頼の数。省いた種別は 0 である。
 * @param count 依頼の数。1つの依頼がいくつかの種別を持つので、種別ごとの数の合計とは別に渡す。
 * @returns 差し戻しの数字。
 */
export function sendBackMetrics(
  byKind: Partial<Metrics["sendBacks"]["changeRequests"]["byKind"]>,
  count: number,
): Metrics["sendBacks"] {
  const { changeRequests } = NO_SEND_BACKS;
  return {
    ...NO_SEND_BACKS,
    changeRequests: {
      ...changeRequests,
      count,
      byKind: { ...changeRequests.byKind, ...byKind },
    },
  };
}

/** 期間の数字の見本。 */
export function metrics(overrides: Partial<Metrics> = {}): Metrics {
  return {
    pullRequestCount: 12,
    mergedCount: 10,
    closedCount: 2,
    closeReasonCounts: {
      intent: 0,
      approach: 1,
      defect: 0,
      too_big: 0,
      other: 0,
      unset: 1,
    },
    mergedUntouched: { numerator: 8, denominator: 12 },
    mergedWithoutHumanCommits: { numerator: 9, denominator: 12 },
    postMergeCiFailures: { numerator: 0, denominator: 3 },
    laterDefects: { numerator: 0, denominator: 10 },
    humanCommitTotal: 1,
    humanChangeRequestTotal: 1,
    findingRevisionTotal: 0,
    humanInputTotal: 2,
    uncountedMergeCount: 0,
    averageFixCount: 0.5,
    stoppedRuns: { numerator: 1, denominator: 14 },
    retryCount: 1,
    medianMsToPullRequest: 42 * 60_000,
    medianMsInReview: 90 * 60_000,
    costUsdPerMerge: 2.314,
    activeMsPerMerge: 18 * 60_000,
    spending: {
      totalUsd: 21.5,
      byWork: { implementation: 12, review: 7.5, investigation: 0, audit: 2 },
    },
    reviews: {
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
        counts: {
          fixed: 0,
          declined: 0,
          answered: 0,
          failed: 0,
          fixing: 0,
          undetermined: 0,
        },
        countsByLabel: {
          must: {
            fixed: 0,
            declined: 0,
            answered: 0,
            failed: 0,
            fixing: 0,
            undetermined: 0,
          },
          imo: {
            fixed: 0,
            declined: 0,
            answered: 0,
            failed: 0,
            fixing: 0,
            undetermined: 0,
          },
          nits: {
            fixed: 0,
            declined: 0,
            answered: 0,
            failed: 0,
            fixing: 0,
            undetermined: 0,
          },
          q: {
            fixed: 0,
            declined: 0,
            answered: 0,
            failed: 0,
            fixing: 0,
            undetermined: 0,
          },
        },
      },
    },
    byChange: NO_BREAKDOWN,
    prePrReviews: NO_PRE_PR_REVIEWS,
    modelCalls: SOME_MODEL_CALLS,
    sendBacks: NO_SEND_BACKS,
    byAspect: NO_ASPECTS,
    internalErrors: {
      count: 0,
      recording: "full",
      since: "2026-11-01T00:00:00.000Z",
    },
    unexpectedStops: {
      count: 0,
      recording: "full",
      since: "2026-11-01T00:00:00.000Z",
    },
    stopReasons: {
      counts: stopReasonCounts({ checks_failed: 1 }),
      awaitedInputCount: 0,
      items: [],
    },
    internalErrorGroups: { rows: [], others: null },
    ...overrides,
  };
}

/** PR も実行もない期間の数字の見本。 */
export function emptyMetrics(): Metrics {
  return metrics({
    pullRequestCount: 0,
    mergedCount: 0,
    closedCount: 0,
    closeReasonCounts: {
      intent: 0,
      approach: 0,
      defect: 0,
      too_big: 0,
      other: 0,
      unset: 0,
    },
    mergedUntouched: { numerator: 0, denominator: 0 },
    mergedWithoutHumanCommits: { numerator: 0, denominator: 0 },
    postMergeCiFailures: { numerator: 0, denominator: 0 },
    laterDefects: { numerator: 0, denominator: 0 },
    averageFixCount: null,
    stoppedRuns: { numerator: 0, denominator: 0 },
    retryCount: 0,
    medianMsToPullRequest: null,
    medianMsInReview: null,
    costUsdPerMerge: null,
    activeMsPerMerge: null,
    spending: {
      totalUsd: 0,
      byWork: { implementation: 0, review: 0, investigation: 0, audit: 0 },
    },
    modelCalls: NO_MODEL_CALLS,
    stopReasons: {
      counts: stopReasonCounts(),
      awaitedInputCount: 0,
      items: [],
    },
  });
}

// 区切りの数字は、期間だけの欄(サーバーの `PeriodOnlyMetric`)を持たない。
function withoutBreakdown(
  full: Metrics,
): MetricsSeries["buckets"][number]["metrics"] {
  const {
    byChange: _byChange,
    prePrReviews: _prePrReviews,
    modelCalls: _modelCalls,
    sendBacks: _sendBacks,
    byAspect: _byAspect,
    stopReasons: _stopReasons,
    internalErrorGroups: _internalErrorGroups,
    ...series
  } = full;
  return series;
}

/** 区切り1つ。数字は、終わった PR の数と、人の手を入れずにマージした数だけを決める。 */
export function bucket(
  since: string,
  until: string,
  ended: number,
  untouched: number,
): MetricsSeries["buckets"][number] {
  return {
    since,
    until,
    metrics: withoutBreakdown(
      metrics({
        pullRequestCount: ended,
        mergedUntouched: { numerator: untouched, denominator: ended },
      }),
    ),
  };
}

/** 区切り1つ。何も数えていない形から、決めたいものだけを替える。 */
export function metricsBucket(
  since: string,
  until: string,
  overrides: Partial<Metrics> = {},
): MetricsSeries["buckets"][number] {
  return {
    since,
    until,
    metrics: withoutBreakdown({ ...emptyMetrics(), ...overrides }),
  };
}

/** レビューの数字の見本。何も数えていない形から、決めたいものだけを替える。 */
export function reviewMetrics(
  overrides: Partial<Metrics["reviews"]> = {},
): Metrics["reviews"] {
  return { ...emptyMetrics().reviews, ...overrides };
}
