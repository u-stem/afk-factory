import { describe, expect, test } from "bun:test";

import {
  parseReviewMention,
  REVIEW_MENTION_OPTIONS,
} from "@/client/features/factory/lib/review-mention";

describe("REVIEW_MENTION_OPTIONS", () => {
  test("lists the four choices in the order of the screen", () => {
    expect(REVIEW_MENTION_OPTIONS.map((option) => option.value)).toEqual([
      "self",
      "author",
      "both",
      "none",
    ]);
  });
});

describe("parseReviewMention", () => {
  test("returns the value that the select returned", () => {
    expect(parseReviewMention("both")).toBe("both");
  });

  test("returns undefined for an unknown word", () => {
    expect(parseReviewMention("everyone")).toBeUndefined();
  });
});
