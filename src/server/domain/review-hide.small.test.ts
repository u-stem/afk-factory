import { describe, expect, test } from "bun:test";

import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/post-attempt";
import {
  isHideDue,
  isReviewHideState,
  type ReviewHide,
} from "@/server/domain/review-hide";

const AT = new Date("2026-12-20T09:00:00.000Z");
const LATER = new Date(AT.getTime() + POST_RETRY_DELAY_MS);

function hide(overrides: Partial<ReviewHide> = {}): ReviewHide {
  return { state: "failed", attempts: 1, updatedAt: AT, ...overrides };
}

describe("isReviewHideState", () => {
  test.each([
    ["hidden", true],
    ["gone", true],
    ["failed", true],
    ["done", false],
  ])("answers for %s", (value, expected) => {
    expect(isReviewHideState(value)).toBe(expected);
  });
});

describe("isHideDue", () => {
  test("is due when it was not tried", () => {
    expect(isHideDue(null, AT)).toBe(true);
  });

  test("is due again after the delay of a failure", () => {
    expect(isHideDue(hide(), LATER)).toBe(true);
  });

  test("is not due within the delay of a failure", () => {
    expect(isHideDue(hide(), AT)).toBe(false);
  });

  test("is not due after the last attempt", () => {
    expect(isHideDue(hide({ attempts: MAX_POST_ATTEMPTS }), LATER)).toBe(false);
  });

  test.each(["hidden", "gone"] as const)(
    "is never due again once it is %s",
    (state) => {
      expect(isHideDue(hide({ state }), LATER)).toBe(false);
    },
  );
});
