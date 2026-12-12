import { describe, expect, test } from "bun:test";

import { createGetRepeatedFailures } from "@/server/application/get-repeated-failures";
import type { MetricsPeriod } from "@/server/domain/metrics";
import {
  type FailedRun,
  REPEATED_FAILURE_THRESHOLD,
} from "@/server/domain/repeated-failures";

const PERIOD: MetricsPeriod = {
  since: new Date("2026-11-30T15:00:00.000Z"),
  until: new Date("2026-12-06T15:00:00.000Z"),
};

const AT = new Date("2026-12-01T00:00:00.000Z");

const RUNS: readonly FailedRun[] = Array.from(
  { length: REPEATED_FAILURE_THRESHOLD },
  (_, index) => ({
    runId: `run-${index}`,
    workItemId: "item-1",
    attempt: index + 1,
    repository: "acme/web",
    failureKind: "setup_failed",
    failedCheck: null,
    startedAt: AT,
    failedAt: AT,
  }),
);

describe("createGetRepeatedFailures", () => {
  test("reads the failed runs of the period", () => {
    const periods: MetricsPeriod[] = [];
    const getRepeatedFailures = createGetRepeatedFailures({
      source: {
        read: (period) => {
          periods.push(period);
          return RUNS;
        },
      },
      grouping: { byCheck: true },
    });

    getRepeatedFailures(PERIOD);

    expect(periods).toEqual([PERIOD]);
  });

  test("groups what it read", () => {
    const getRepeatedFailures = createGetRepeatedFailures({
      source: { read: () => RUNS },
      grouping: { byCheck: true },
    });

    expect(getRepeatedFailures(PERIOD).groups[0]?.runCount).toBe(
      REPEATED_FAILURE_THRESHOLD,
    );
  });

  test("groups the way it was told to", () => {
    const named = RUNS.map((run, index) => ({
      ...run,
      failureKind: "checks_failed" as const,
      failedCheck: `check-${index}`,
    }));
    const getRepeatedFailures = createGetRepeatedFailures({
      source: { read: () => named },
      grouping: { byCheck: false },
    });

    expect(getRepeatedFailures(PERIOD).groups[0]?.failedCheck).toBeNull();
  });
});
