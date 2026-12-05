import { describe, expect, test } from "bun:test";

import type {
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import {
  attemptFailureOf,
  attemptFigures,
  attemptPullRequestOf,
  isAttemptExpandable,
  isAttemptOpen,
} from "@/client/features/work-items/lib/run-attempts";
import type { RunLimits } from "@/client/features/work-items/lib/run-summary";

const MINUTE_MS = 60_000;

describe("isAttemptOpen", () => {
  test.each<[string, string, boolean]>([
    ["the newest attempt", "run-2", true],
    ["an older attempt", "run-1", false],
  ])("opens only the newest attempt by default (%s)", (_case, id, expected) => {
    expect(isAttemptOpen(id, "run-2", new Map())).toBe(expected);
  });

  test.each<[string, string, boolean]>([
    ["closed newest attempt", "run-2", false],
    ["opened older attempt", "run-1", true],
  ])("follows what the person chose (%s)", (_case, id, chosen) => {
    expect(isAttemptOpen(id, "run-2", new Map([[id, chosen]]))).toBe(chosen);
  });
});

describe("isAttemptExpandable", () => {
  test.each<[RunResult, boolean]>([
    ["running", true],
    ["failed", true],
    ["succeeded", false],
  ])("has a body to open unless it succeeded (%s)", (result, expected) => {
    expect(isAttemptExpandable(result)).toBe(expected);
  });
});

const LIMITS: RunLimits = { fixLimit: 2, timeLimitMinutes: 60, budgetUsd: 10 };

describe("attemptFigures", () => {
  const NOW = Date.parse("2026-12-04T01:12:00.000Z");

  function attempt(result: RunResult) {
    return {
      result,
      startedAt: "2026-12-04T01:00:00.000Z",
      activeMs: 8 * MINUTE_MS,
      pausedMs: 0,
      costUsd: 1.234,
    };
  }

  test("adds the limits to a running attempt", () => {
    expect(attemptFigures(attempt("running"), LIMITS, NOW)).toEqual([
      "12 分 / 1 時間",
      "$1.23 / $10.00",
    ]);
  });

  test("adds the limits to a paused attempt", () => {
    expect(attemptFigures(attempt("paused"), LIMITS, NOW)).toEqual([
      "8 分 / 1 時間",
      "$1.23 / $10.00",
    ]);
  });

  test.each<RunResult>(["succeeded", "failed", "canceled"])(
    "leaves the limits out of an ended attempt (%s)",
    (result) => {
      expect(attemptFigures(attempt(result), LIMITS, NOW)).toEqual([
        "8 分",
        "$1.23",
      ]);
    },
  );

  test("leaves the limits out when they are unknown", () => {
    expect(attemptFigures(attempt("running"), undefined, NOW)).toEqual([
      "12 分",
      "$1.23",
    ]);
  });
});

describe("attemptPullRequestOf", () => {
  const PR_URL = "https://github.com/example/repo/pull/34";
  const OLD_URL = "https://github.com/example/repo/pull/33";

  test("links the pull request of an earlier attempt", () => {
    expect(
      attemptPullRequestOf({ prNumber: 33, prUrl: OLD_URL }, PR_URL),
    ).toEqual({ number: 33, url: OLD_URL });
  });

  test("links the pull request when the side panel shows none", () => {
    expect(attemptPullRequestOf({ prNumber: 34, prUrl: PR_URL }, null)).toEqual(
      { number: 34, url: PR_URL },
    );
  });

  test.each<[string, { prNumber: number | null; prUrl: string | null }]>([
    ["the pull request in the side panel", { prNumber: 34, prUrl: PR_URL }],
    ["no pull request", { prNumber: null, prUrl: null }],
  ])("links nothing (%s)", (_case, run) => {
    expect(attemptPullRequestOf(run, PR_URL)).toBeUndefined();
  });
});

describe("attemptFailureOf", () => {
  const FAILED = {
    result: "failed" as const,
    failureKind: "checks_failed" as const,
    failedCheck: "test",
    failureDetail: "check test failed:\nexpected 1\n",
  };

  test("leaves the reason out of the attempt shown in the notice", () => {
    expect(attemptFailureOf(FAILED, true, "failed")).toEqual({
      reason: undefined,
      check: "test",
      output: { output: "expected 1\n" },
    });
  });

  test.each<[string, boolean, WorkItemStatus]>([
    ["an earlier attempt of a failed item", false, "failed"],
    ["the newest attempt of an item waiting again", true, "todo"],
  ])("keeps the reason nothing else shows (%s)", (_case, newest, status) => {
    expect(attemptFailureOf(FAILED, newest, status)?.reason).toBe(
      "検証が通りませんでした",
    );
  });

  test("has no reason without a failure kind", () => {
    expect(
      attemptFailureOf(
        {
          ...FAILED,
          failureKind: null,
          failedCheck: null,
          failureDetail: "boom",
        },
        false,
        "failed",
      ),
    ).toEqual({ reason: undefined, check: null, output: { output: "boom" } });
  });

  test("gives nothing when nothing is left to show", () => {
    expect(
      attemptFailureOf(
        {
          result: "failed",
          failureKind: "time_exceeded",
          failedCheck: null,
          failureDetail: null,
        },
        true,
        "failed",
      ),
    ).toBeUndefined();
  });

  test("gives nothing for an attempt that did not fail", () => {
    expect(
      attemptFailureOf({ ...FAILED, result: "canceled" }, false, "canceled"),
    ).toBeUndefined();
  });
});
