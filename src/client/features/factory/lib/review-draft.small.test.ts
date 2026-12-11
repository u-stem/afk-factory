import { describe, expect, test } from "bun:test";

import {
  parseReviewDraft,
  REVIEW_DRAFT_OPTIONS,
} from "@/client/features/factory/lib/review-draft";

describe("REVIEW_DRAFT_OPTIONS", () => {
  test("lists the three choices from the strictest", () => {
    expect(REVIEW_DRAFT_OPTIONS.map((option) => option.value)).toEqual([
      "all",
      "others",
      "none",
    ]);
  });

  test("says plainly that the reviews are sent at once with none", () => {
    expect(
      REVIEW_DRAFT_OPTIONS.find((option) => option.value === "none")
        ?.description,
    ).toContain("ほかの人の PR にも、あなたが読む前に、レビューが載ります。");
  });
});

describe("parseReviewDraft", () => {
  test("returns the value that the select returned", () => {
    expect(parseReviewDraft("all")).toBe("all");
  });

  test("returns undefined for an unknown word", () => {
    expect(parseReviewDraft("some")).toBeUndefined();
  });
});
