import type { Metrics, MetricsSeries } from "@/shared/api-types";

type PullRequestGroup =
  Metrics["byChange"]["pullRequests"]["bySize"]["under_50"];
type ReviewGroup = Metrics["byChange"]["reviews"]["bySize"]["under_50"];

const NO_PULL_REQUESTS: PullRequestGroup = {
  pullRequestCount: 0,
  mergedCount: 0,
  mergedUntouched: { numerator: 0, denominator: 0 },
  revertedMerges: { numerator: 0, denominator: 0 },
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

// 既定は、何も数えない区分にする。「変更」のタブの試験だけが、`byChange` を指定する。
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
      factory_config: NO_PULL_REQUESTS,
      test_deleted: NO_PULL_REQUESTS,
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
    byRisk: {
      low: NO_PULL_REQUESTS,
      medium: NO_PULL_REQUESTS,
      high: NO_PULL_REQUESTS,
      unrecorded: NO_PULL_REQUESTS,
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
    run_limit: 0,
    extension_mismatch: 0,
    agent_error: 0,
    no_report: 0,
    unreadable_record: 0,
  },
  skipReasonCounts: { empty_diff: 0, budget_short: 0, time_short: 0 },
  costUsdPerReview: null,
  findingCounts: { must: 0, imo: 0, nits: 0, q: 0 },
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
    revertedMerges: { numerator: 1, denominator: 10 },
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
    reviews: {
      count: 0,
      executedCount: 0,
      readOnlyCount: 0,
      costUsdPerReview: null,
      costUsdPerExecutedReview: null,
      costUsdPerReadOnlyReview: null,
      activeMsPerReview: null,
      findingCounts: { must: 0, imo: 0, nits: 0, q: 0 },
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
    revertedMerges: { numerator: 0, denominator: 0 },
    postMergeCiFailures: { numerator: 0, denominator: 0 },
    laterDefects: { numerator: 0, denominator: 0 },
    averageFixCount: null,
    stoppedRuns: { numerator: 0, denominator: 0 },
    retryCount: 0,
    medianMsToPullRequest: null,
    medianMsInReview: null,
    costUsdPerMerge: null,
    activeMsPerMerge: null,
  });
}

// 区切りの数字は、変更の要約の区分(`byChange`)と、PR 前のレビューの数字(`prePrReviews`)を持たない。
function withoutBreakdown(
  full: Metrics,
): MetricsSeries["buckets"][number]["metrics"] {
  const { byChange: _byChange, prePrReviews: _prePrReviews, ...series } = full;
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

/** レビューの区切り1つ。数字は、レビューの回数と、コードを動かしたレビューの数だけを決める。PR の数は 0 にする。 */
export function reviewBucket(
  since: string,
  until: string,
  count: number,
  executed: number,
): MetricsSeries["buckets"][number] {
  const base = emptyMetrics();
  return {
    since,
    until,
    metrics: withoutBreakdown({
      ...base,
      reviews: {
        ...base.reviews,
        count,
        executedCount: executed,
        readOnlyCount: count - executed,
      },
    }),
  };
}
