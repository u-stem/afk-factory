import { describe, expect, test } from "bun:test";

import {
  createGetMetrics,
  createGetSeriesMetrics,
} from "@/server/application/get-metrics";
import type {
  MetricsInput,
  MetricsPeriod,
  MetricsScope,
} from "@/server/domain/metrics";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs";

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

describe("createGetMetrics", () => {
  test("reads everything for the numbers of a period", () => {
    const scopes: (MetricsScope | undefined)[] = [];
    const getMetrics = createGetMetrics({
      source: {
        read: (_period, scope) => {
          scopes.push(scope);
          return INPUT;
        },
      },
    });

    getMetrics(PERIOD);

    expect(scopes).toEqual(["full"]);
  });
});

describe("createGetSeriesMetrics", () => {
  test("reads only what the numbers of a bucket use", () => {
    const scopes: (MetricsScope | undefined)[] = [];
    const getSeriesMetrics = createGetSeriesMetrics({
      source: {
        read: (_period, scope) => {
          scopes.push(scope);
          return INPUT;
        },
      },
    });

    getSeriesMetrics(PERIOD);

    expect(scopes).toEqual(["series"]);
  });

  test("computes the numbers from what it read, without the breakdowns", () => {
    const getSeriesMetrics = createGetSeriesMetrics({
      source: { read: () => INPUT },
    });

    expect(Object.keys(getSeriesMetrics(PERIOD))).not.toContain("byChange");
  });

  test("computes the numbers without the model calls", () => {
    const getSeriesMetrics = createGetSeriesMetrics({
      source: { read: () => INPUT },
    });

    expect(Object.keys(getSeriesMetrics(PERIOD))).not.toContain("modelCalls");
  });
});
