import { describe, expect, test } from "bun:test";

import { openPointsText } from "@/shared/open-points-text";

describe("openPointsText", () => {
  test.each([
    [2, "マージの前に決めることが2つあります"],
    [10, "マージの前に決めることが10件あります"],
  ])("says how many points are open (%d)", (openPointCount, title) => {
    expect(openPointsText({ status: "in_review", openPointCount })).toBe(title);
  });

  test.each([
    ["there is no point", { status: "in_review", openPointCount: 0 }],
    ["the server does not tell", { status: "in_review" }],
    [
      "the item does not wait for the review",
      { status: "done", openPointCount: 2 },
    ],
  ] as const)("says nothing when %s", (_case, item) => {
    expect(openPointsText(item)).toBeUndefined();
  });
});
