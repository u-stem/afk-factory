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
    claudeCodeVersions: [],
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

  describe("claudeCodeVersion", () => {
    // 版が 2.1.1 の実行は、しきい値と同じ数だけある。残りは別の版で、起動の記録を持たない実行もある。
    const MIXED: readonly FailedRun[] = [
      ...RUNS.map((run) => ({ ...run, claudeCodeVersions: ["2.1.1"] })),
      ...RUNS.map((run, index) => ({
        ...run,
        runId: `other-${index}`,
        claudeCodeVersions: index === 0 ? [] : ["2.1.2"],
      })),
    ];

    function groupsOf(claudeCodeVersion: string | undefined) {
      return createGetRepeatedFailures({
        source: { read: () => MIXED },
        grouping: { byCheck: true },
      })(PERIOD, { claudeCodeVersion }).groups;
    }

    test("counts only the failed runs that used the version", () => {
      expect(groupsOf("2.1.1")[0]?.runCount).toBe(REPEATED_FAILURE_THRESHOLD);
    });

    test("reports nothing when too few failed runs used the version", () => {
      expect(groupsOf("2.1.2")).toEqual([]);
    });

    test("reports nothing for a version no run used", () => {
      expect(groupsOf("9.9.9")).toEqual([]);
    });

    test("does not narrow when it is left out", () => {
      expect(groupsOf(undefined)[0]?.runCount).toBe(MIXED.length);
    });

    test("does not narrow when no filter is given", () => {
      const getRepeatedFailures = createGetRepeatedFailures({
        source: { read: () => MIXED },
        grouping: { byCheck: true },
      });

      expect(getRepeatedFailures(PERIOD).groups[0]?.runCount).toBe(
        MIXED.length,
      );
    });
  });
});
