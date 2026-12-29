import { describe, expect, test } from "bun:test";

import { autoReviewLine } from "@/shared/auto-review-text";

describe("autoReviewLine", () => {
  test("says why the review was requested", () => {
    expect(
      autoReviewLine({
        reasons: [{ reason: "注意が必要な変更" }, { reason: "大きい変更" }],
      }),
    ).toBe("PR 後のレビューを自動で依頼（注意が必要な変更、大きい変更）");
  });
});
