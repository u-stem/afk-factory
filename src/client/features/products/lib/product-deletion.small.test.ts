import { describe, expect, test } from "bun:test";

import { confirmsDeletion } from "@/client/features/products/lib/product-deletion";

describe("confirmsDeletion", () => {
  test.each<[string, number, boolean]>([
    ["no work item", 0, false],
    ["one work item", 1, true],
    ["some work items", 3, true],
  ])(
    "asks only when work items would become undecided (%s)",
    (_case, count, expected) => {
      expect(confirmsDeletion(count)).toBe(expected);
    },
  );
});
