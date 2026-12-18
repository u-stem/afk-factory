import { describe, expect, test } from "bun:test";

import { FIX_LIMITS } from "@/server/domain/fix-limits";
import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";

describe("FIX_LIMITS", () => {
  test("leaves a bounded number of rounds uncounted for the formatting", () => {
    expect(FIX_LIMITS.formatRounds).toBe(2);
  });

  test("asks for the reserve of the pull request text on top of the smallest fix", () => {
    expect(FIX_LIMITS.minBudgetUsd).toBe(1 + PRE_PR_REVIEW_LIMITS.reserveUsd);
  });

  test("asks for the reserve of the pull request text only for a format fix", () => {
    expect(FIX_LIMITS.minFormatBudgetUsd).toBe(PRE_PR_REVIEW_LIMITS.reserveUsd);
  });
});
