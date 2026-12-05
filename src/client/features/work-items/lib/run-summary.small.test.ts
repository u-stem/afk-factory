import { describe, expect, test } from "bun:test";

import type {
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  costText,
  currentPullRequestOf,
  currentRunOf,
  elapsedMs,
  timeText,
} from "@/client/features/work-items/lib/run-summary";

const MINUTE_MS = 60_000;

describe("elapsedMs", () => {
  test("counts from the start while running", () => {
    const run = {
      result: "running" as const,
      startedAt: "2026-12-04T01:00:00.000Z",
      activeMs: 5 * MINUTE_MS,
      pausedMs: 0,
    };

    const elapsed = elapsedMs(run, Date.parse("2026-12-04T01:12:00.000Z"));

    expect(elapsed).toBe(12 * MINUTE_MS);
  });

  test.each<RunResult>(["succeeded", "failed"])(
    "uses the active time once the run has ended (%s)",
    (result) => {
      const run = {
        result,
        startedAt: "2026-12-04T01:00:00.000Z",
        activeMs: 5 * MINUTE_MS,
        pausedMs: 0,
      };

      const elapsed = elapsedMs(run, Date.parse("2026-12-04T03:00:00.000Z"));

      expect(elapsed).toBe(5 * MINUTE_MS);
    },
  );

  test("leaves out the paused time of a running run", () => {
    const startedAt = "2026-12-04T01:00:00.000Z";

    expect(
      elapsedMs(
        { result: "running", startedAt, activeMs: 0, pausedMs: 60_000 },
        Date.parse(startedAt) + 300_000,
      ),
    ).toBe(240_000);
  });

  test("uses the active time of a paused run", () => {
    expect(
      elapsedMs(
        {
          result: "paused",
          startedAt: "2026-12-04T01:00:00.000Z",
          activeMs: 90_000,
          pausedMs: 0,
        },
        Date.parse("2026-12-04T02:00:00.000Z"),
      ),
    ).toBe(90_000);
  });
});

describe("currentRunOf", () => {
  const runs = [{ attempt: 2 }, { attempt: 1 }];

  test.each<WorkItemStatus>([
    "running",
    "in_review",
    "failed",
    "done",
    "canceled",
  ])("picks the newest run (%s)", (status) => {
    expect(currentRunOf(status, runs)).toEqual({ attempt: 2 });
  });

  test("has no current run while the item waits again", () => {
    expect(currentRunOf("todo", runs)).toBeUndefined();
  });

  test("has no current run before the first run", () => {
    expect(currentRunOf("running", [])).toBeUndefined();
  });
});

describe("timeText", () => {
  test.each([
    ["limit under an hour", 12, 45, "12 分 / 45 分"],
    ["limit of whole hours", 12, 60, "12 分 / 1 時間"],
    ["both over an hour", 65, 90, "1 時間 5 分 / 1 時間 30 分"],
  ])(
    "writes the time and the limit in the same units (%s)",
    (_case, elapsedMinutes, limitMinutes, expected) => {
      expect(timeText(elapsedMinutes * MINUTE_MS, limitMinutes)).toBe(expected);
    },
  );

  test("leaves out the limit when it is unknown", () => {
    expect(timeText(12 * MINUTE_MS, undefined)).toBe("12 分");
  });
});

describe("costText", () => {
  test("adds the budget", () => {
    expect(costText(1.234, 10)).toBe("$1.23 / $10.00");
  });

  test("leaves out the budget when it is unknown", () => {
    expect(costText(1.234, undefined)).toBe("$1.23");
  });
});

describe("currentPullRequestOf", () => {
  const PR_URL = "https://github.com/example/repo/pull/34";

  test("gives the pull request of the current run", () => {
    expect(currentPullRequestOf({ prNumber: 34, prUrl: PR_URL })).toEqual({
      number: 34,
      url: PR_URL,
    });
  });

  test.each<
    [string, { prNumber: number | null; prUrl: string | null } | undefined]
  >([
    ["no current run", undefined],
    ["no number", { prNumber: null, prUrl: PR_URL }],
    ["no URL", { prNumber: 34, prUrl: null }],
  ])("gives nothing (%s)", (_case, run) => {
    expect(currentPullRequestOf(run)).toBeUndefined();
  });
});
