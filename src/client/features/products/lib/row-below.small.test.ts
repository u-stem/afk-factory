import { describe, expect, test } from "bun:test";

import { ciShowsFirst } from "@/client/features/products/lib/row-below";

describe("ciShowsFirst", () => {
  test.each([
    ["awaiting_approval", "unchecked", true],
    ["awaiting_approval", "accepted", true],
    ["awaiting_approval", "safe", true],
    ["awaiting_approval", "needs_decision", false],
    ["failed", "needs_decision", false],
    ["drafting", "unchecked", false],
    ["verify_queued", "unchecked", false],
    ["verifying", "accepted", false],
    ["in_review", "unchecked", false],
    ["config_missing", "held", false],
    [null, "needs_decision", false],
  ] as const)(
    "orders the CI display first only when preparation is the only band (%s, %s)",
    (preparation, ci, first) => {
      expect(ciShowsFirst(preparation, ci)).toBe(first);
    },
  );
});
