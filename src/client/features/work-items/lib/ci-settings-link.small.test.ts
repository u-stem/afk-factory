import { describe, expect, test } from "bun:test";

import { ciSettingsProductId } from "@/client/features/work-items/lib/ci-settings-link";

describe("ciSettingsProductId", () => {
  test.each([["todo"], ["paused"]] as const)(
    "leads a CI-marked item to its product (%s)",
    (status) => {
      expect(
        ciSettingsProductId({
          status,
          startBlocker: "ci_exposure",
          productId: "product-a",
        }),
      ).toBe("product-a");
    },
  );

  test.each([
    [
      "another mark",
      { status: "todo", startBlocker: "no_push", productId: "product-a" },
    ],
    ["no mark", { status: "todo", startBlocker: null, productId: "product-a" }],
    [
      "no product",
      { status: "todo", startBlocker: "ci_exposure", productId: null },
    ],
    [
      "a running item",
      {
        status: "running",
        startBlocker: "ci_exposure",
        productId: "product-a",
      },
    ],
  ] as const)("leads nowhere (%s)", (_case, item) => {
    expect(ciSettingsProductId(item)).toBeNull();
  });
});
