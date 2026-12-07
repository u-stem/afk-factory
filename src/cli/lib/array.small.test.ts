import { describe, expect, test } from "bun:test";

import { valueAt } from "@/cli/lib/array";

describe("valueAt", () => {
  test("reads the item at the index", () => {
    expect(valueAt([1, 2, 3], 1, 0)).toBe(2);
  });

  test("returns the fallback outside the range", () => {
    expect(valueAt([1, 2, 3], 3, 0)).toBe(0);
  });
});
