import type { Metrics, MetricsSeries } from "@/shared/api-types";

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
    metrics: metrics({
      pullRequestCount: ended,
      mergedUntouched: { numerator: untouched, denominator: ended },
    }),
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
    metrics: {
      ...base,
      reviews: {
        ...base.reviews,
        count,
        executedCount: executed,
        readOnlyCount: count - executed,
      },
    },
  };
}
