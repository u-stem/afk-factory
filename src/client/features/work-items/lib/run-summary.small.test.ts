import { describe, expect, test } from "bun:test";

import type {
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  currentPullRequestOf,
  currentRunOf,
  elapsedMs,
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
