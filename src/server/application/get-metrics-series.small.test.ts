import { describe, expect, test } from "bun:test";

import { createGetMetricsSeries } from "@/server/application/get-metrics-series";
import {
  computeMetrics,
  type Metrics,
  toSeriesMetrics,
} from "@/server/domain/metrics";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs";

const EMPTY: Metrics = computeMetrics({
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
});

// 2026-12-06 の昼(JST)。
const NOW = new Date("2026-12-06T03:00:00.000Z");

function setup() {
  const asked: [string, string][] = [];
  const getMetricsSeries = createGetMetricsSeries({
    getSeriesMetrics: (since, until) => {
      asked.push([since, until]);
      return toSeriesMetrics({ ...EMPTY, retryCount: asked.length });
    },
    clock: { now: () => NOW },
  });
  return { asked, getMetricsSeries };
}

describe("createGetMetricsSeries", () => {
  test("asks for the numbers of each bucket once, oldest first", () => {
    const { asked, getMetricsSeries } = setup();

    getMetricsSeries({ since: "2026-12-01", until: "2026-12-10", by: "week" });

    expect(asked).toEqual([
      ["2026-12-01", "2026-12-07"],
      ["2026-12-08", "2026-12-10"],
    ]);
  });

  test("returns the numbers beside the days of each bucket", () => {
    const { getMetricsSeries } = setup();

    const result = getMetricsSeries({
      since: "2026-12-01",
      until: "2026-12-02",
      by: "day",
    });

    expect(result).toEqual({
      ok: true,
      value: {
        by: "day",
        buckets: [
          {
            since: "2026-12-01",
            until: "2026-12-01",
            metrics: toSeriesMetrics({ ...EMPTY, retryCount: 1 }),
          },
          {
            since: "2026-12-02",
            until: "2026-12-02",
            metrics: toSeriesMetrics({ ...EMPTY, retryCount: 2 }),
          },
        ],
      },
    });
  });

  test("ends at today in Japan time when the end is omitted", () => {
    const { asked, getMetricsSeries } = setup();

    getMetricsSeries({ since: "2026-12-05", until: undefined, by: "day" });

    expect(asked.at(-1)).toEqual(["2026-12-06", "2026-12-06"]);
  });

  test("uses the day in Japan time, not in UTC, as today", () => {
    const asked: [string, string][] = [];
    const getMetricsSeries = createGetMetricsSeries({
      getSeriesMetrics: (since, until) => {
        asked.push([since, until]);
        return toSeriesMetrics(EMPTY);
      },
      clock: { now: () => new Date("2026-12-05T15:30:00.000Z") },
    });

    getMetricsSeries({ since: "2026-12-06", until: undefined, by: "day" });

    expect(asked).toEqual([["2026-12-06", "2026-12-06"]]);
  });

  test("refuses a start after today when the end is omitted", () => {
    const { getMetricsSeries } = setup();

    const result = getMetricsSeries({
      since: "2026-12-07",
      until: undefined,
      by: "day",
    });

    expect(result).toEqual({ ok: false, reason: "since_after_until" });
  });

  test("refuses too many buckets without asking for any numbers", () => {
    const { asked, getMetricsSeries } = setup();

    getMetricsSeries({ since: "2026-01-01", until: "2026-12-06", by: "day" });

    expect(asked).toEqual([]);
  });

  test("names the reason when there are too many buckets", () => {
    const { getMetricsSeries } = setup();

    const result = getMetricsSeries({
      since: "2026-01-01",
      until: "2026-12-06",
      by: "day",
    });

    expect(result).toEqual({ ok: false, reason: "too_many_buckets" });
  });
});
