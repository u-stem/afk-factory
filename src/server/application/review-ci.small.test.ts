import { describe, expect, test } from "bun:test";

import { hasFailedCheck, reviewCiOf } from "@/server/application/review-ci";
import type { CheckOutcome, HeadChecks } from "@/server/domain/commit-checks";

const HEAD = "a".repeat(40);

function reading(
  outcomes: readonly CheckOutcome[],
  overrides: Partial<HeadChecks> = {},
): HeadChecks {
  return {
    state: "open",
    headSha: HEAD,
    checks: outcomes.map((outcome, index) => ({
      name: `job-${index}`,
      outcome,
    })),
    omitted: 0,
    rollupPending: false,
    ...overrides,
  };
}

describe("reviewCiOf", () => {
  test("is unavailable when the checks could not be read", () => {
    expect(reviewCiOf(undefined, HEAD)).toEqual({ kind: "unavailable" });
  });

  test("is unavailable when the checks belong to another commit", () => {
    expect(reviewCiOf(reading(["success"]), "b".repeat(40))).toEqual({
      kind: "unavailable",
    });
  });

  test("says none when no check was reported", () => {
    expect(reviewCiOf(reading([]), HEAD)).toEqual({ kind: "none" });
  });

  test("reports finished checks as not running", () => {
    expect(reviewCiOf(reading(["success", "failure"]), HEAD)).toEqual({
      kind: "reported",
      running: false,
      checks: [
        { name: "job-0", outcome: "success" },
        { name: "job-1", outcome: "failure" },
      ],
      omitted: 0,
    });
  });

  test("reports checks that are still going as running", () => {
    expect(reviewCiOf(reading(["in_progress"]), HEAD)).toMatchObject({
      kind: "reported",
      running: true,
    });
  });

  test("passes the number of checks that were left out", () => {
    expect(
      reviewCiOf(reading(["success"], { omitted: 4 }), HEAD),
    ).toMatchObject({ omitted: 4 });
  });
});

describe("hasFailedCheck", () => {
  test("is true when a check failed", () => {
    expect(
      hasFailedCheck(reviewCiOf(reading(["success", "failure"]), HEAD)),
    ).toBe(true);
  });

  test("is false when every check passed", () => {
    expect(hasFailedCheck(reviewCiOf(reading(["success"]), HEAD))).toBe(false);
  });

  test("is false when a check was only cancelled", () => {
    expect(hasFailedCheck(reviewCiOf(reading(["cancelled"]), HEAD))).toBe(
      false,
    );
  });

  test("is false when there is no result", () => {
    expect(hasFailedCheck({ kind: "none" })).toBe(false);
  });
});
