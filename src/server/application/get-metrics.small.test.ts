import { describe, expect, test } from "bun:test";

import { createGetMetrics } from "@/server/application/get-metrics";
import type { MetricsInput, MetricsPeriod } from "@/server/domain/metrics";

const PERIOD: MetricsPeriod = {
  since: new Date("2026-11-30T15:00:00.000Z"),
  until: new Date("2026-12-06T15:00:00.000Z"),
};

const INPUT: MetricsInput = {
  pullRequests: [],
  startedRuns: [],
  retryCount: 2,
  mergedItemRuns: [],
  reviews: [],
  handedOffFindings: [],
  prePrReviews: { records: [], atPullRequests: [], pairs: [] },
};

describe("createGetMetrics", () => {
  test("reads the records of the period", () => {
    const periods: MetricsPeriod[] = [];
    const getMetrics = createGetMetrics({
      source: {
        read: (period) => {
          periods.push(period);
          return INPUT;
        },
      },
    });

    getMetrics(PERIOD);

    expect(periods).toEqual([PERIOD]);
  });

  test("computes the numbers from what it read", () => {
    const getMetrics = createGetMetrics({ source: { read: () => INPUT } });

    expect(getMetrics(PERIOD).retryCount).toBe(2);
  });
});
