import { describe, expect, test } from "bun:test";

import {
  CHECK_OUTCOMES,
  type CheckOutcome,
  ciProgress,
  isCheckOutcome,
  isFailedOutcome,
  isRunningOutcome,
} from "@/server/domain/commit-checks";

function reading(
  outcomes: readonly CheckOutcome[],
  extra: { omitted?: number; rollupPending?: boolean } = {},
) {
  return {
    checks: outcomes.map((outcome, index) => ({
      name: `job-${index}`,
      outcome,
    })),
    omitted: extra.omitted ?? 0,
    rollupPending: extra.rollupPending ?? false,
  };
}

describe("ciProgress", () => {
  test("says none when no check was reported", () => {
    expect(ciProgress(reading([]))).toBe("none");
  });

  test("says finished when every check is done", () => {
    expect(ciProgress(reading(["success", "failure", "skipped"]))).toBe(
      "finished",
    );
  });

  test.each(["queued", "in_progress", "pending"] as const)(
    "says running while a check is %s",
    (outcome) => {
      expect(ciProgress(reading(["success", outcome]))).toBe("running");
    },
  );

  test("says running when the rollup is pending but no read check is", () => {
    expect(
      ciProgress(reading(["success"], { rollupPending: true, omitted: 1 })),
    ).toBe("running");
  });

  test("says finished when checks were left out but none is pending", () => {
    expect(ciProgress(reading([], { omitted: 3 }))).toBe("finished");
  });

  test("does not count an expected status as running", () => {
    expect(ciProgress(reading(["success", "expected"]))).toBe("finished");
  });
});

describe("outcomes", () => {
  test.each(CHECK_OUTCOMES)("%s is a known outcome", (outcome) => {
    expect(isCheckOutcome(outcome)).toBe(true);
  });

  test("rejects a word that GitHub does not use", () => {
    expect(isCheckOutcome("exploded")).toBe(false);
  });

  test.each(["queued", "in_progress", "pending"] as const)(
    "%s is running",
    (outcome) => {
      expect(isRunningOutcome(outcome)).toBe(true);
    },
  );

  test("a finished outcome is not running", () => {
    expect(isRunningOutcome("success")).toBe(false);
  });

  test.each([
    "failure",
    "timed_out",
    "action_required",
    "startup_failure",
    "error",
  ] as const)("%s is a failure", (outcome) => {
    expect(isFailedOutcome(outcome)).toBe(true);
  });

  test.each([
    "success",
    "skipped",
    "neutral",
    "stale",
    "unknown",
    "cancelled",
  ] as const)("%s is not a failure", (outcome) => {
    expect(isFailedOutcome(outcome)).toBe(false);
  });
});
