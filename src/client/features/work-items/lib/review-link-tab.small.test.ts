import { describe, expect, test } from "bun:test";

import { reviewLinkTab } from "@/client/features/work-items/lib/review-link-tab";

describe("reviewLinkTab", () => {
  test.each(["reported", "done"] as const)(
    "opens the result of a review in the state %s",
    (status) => {
      expect(reviewLinkTab(status)).toBe("result");
    },
  );

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "canceled",
    "failed",
  ] as const)("opens the description of a review in the state %s", (status) => {
    expect(reviewLinkTab(status)).toBe("description");
  });
});
