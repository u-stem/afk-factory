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

describe("the description of a choice", () => {
  test("says that the author is notified for a choice that calls the author", () => {
    expect(
      REVIEW_MENTION_OPTIONS.find((option) => option.value === "author")
        ?.description,
    ).toContain("その人に、通知が届きます。");
  });

  test("says plainly that nobody is called, also for the own pull request", () => {
    expect(
      REVIEW_MENTION_OPTIONS.find((option) => option.value === "none")
        ?.description,
    ).toBe("だれも呼びません。あなたの PR でも、同じです。");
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
