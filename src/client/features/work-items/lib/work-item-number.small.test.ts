import { describe, expect, test } from "bun:test";

import { formatWorkItemNumber } from "@/client/features/work-items/lib/work-item-number";

describe("formatWorkItemNumber", () => {
  test("prefixes the number with a hash", () => {
    expect(formatWorkItemNumber(12)).toBe("#12");
  });
});
