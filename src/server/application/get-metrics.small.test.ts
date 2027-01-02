import { describe, expect, test } from "bun:test";

import {
  createGetMetrics,
  createGetSeriesMetrics,
} from "@/server/application/get-metrics";
import type { MetricsSource } from "@/server/application/ports/metrics-source";
import type { MetricsInput, MetricsPeriod } from "@/server/domain/metrics";
import { NO_FAILURE_RECORDS } from "@/server/domain/metrics-failures.test-support";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs.test-support";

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
  internalErrorCounts: [],
};

// 読み出しの代わり。使わない方を呼んだら投げる。
function sourceOf(changes: Partial<MetricsSource>): MetricsSource {
  const unused = () => {
    throw new Error("Not used in this test");
  };
  return {
    read: unused,
    readSeries: unused,
    repositories: unused,
    ...changes,
  };
}

describe("createGetMetrics", () => {
  test("reads the records of the period", () => {
    const periods: MetricsPeriod[] = [];
    const getMetrics = createGetMetrics({
      source: sourceOf({
        read: (period) => {
          periods.push(period);
          return INPUT;
        },
      }),
    });

    getMetrics(PERIOD);

    expect(periods).toEqual([PERIOD]);
  });

  test("computes the numbers from what it read", () => {
    const getMetrics = createGetMetrics({
      source: sourceOf({ read: () => INPUT }),
    });

    expect(getMetrics(PERIOD).retryCount).toBe(2);
  });
});

describe("the scope", () => {
  test("goes as it is to both readings", () => {
    const scope = { productId: null, repository: "acme/web" };
    const asked: unknown[] = [];
    const source = sourceOf({
      read: (_period, given) => {
        asked.push(given);
        return INPUT;
      },
      readSeries: (_periods, given) => {
        asked.push(given);
        return [INPUT];
      },
    });

    createGetMetrics({ source })(PERIOD, scope);
    createGetSeriesMetrics({ source })([PERIOD], scope);

    expect(asked).toEqual([scope, scope]);
  });
});

describe("createGetSeriesMetrics", () => {
  const NEXT: MetricsPeriod = {
    since: PERIOD.until,
    until: new Date("2026-12-13T15:00:00.000Z"),
  };

  test("reads the records of all the periods at once", () => {
    const asked: (readonly MetricsPeriod[])[] = [];
    const getSeriesMetrics = createGetSeriesMetrics({
      source: sourceOf({
        readSeries: (periods) => {
          asked.push(periods);
          return periods.map(() => INPUT);
        },
      }),
    });

    getSeriesMetrics([PERIOD, NEXT]);

    expect(asked).toEqual([[PERIOD, NEXT]]);
  });

  test("computes the numbers of each period in the order it read them", () => {
    const getSeriesMetrics = createGetSeriesMetrics({
      source: sourceOf({
        readSeries: () => [INPUT, { ...INPUT, retryCount: 5 }],
      }),
    });

    expect(
      getSeriesMetrics([PERIOD, NEXT]).map(({ retryCount }) => retryCount),
    ).toEqual([2, 5]);
  });

  test.each(["byChange", "modelCalls"])(
    "computes the numbers without %s, which only a whole period has",
    (key) => {
      const getSeriesMetrics = createGetSeriesMetrics({
        source: sourceOf({ readSeries: () => [INPUT] }),
      });

      expect(getSeriesMetrics([PERIOD]).flatMap(Object.keys)).not.toContain(
        key,
      );
    },
  );
});
