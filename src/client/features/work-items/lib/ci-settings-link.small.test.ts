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
          run: null,
        }),
      ).toBe("product-a");
    },
  );

  test.each([
    [
      "another mark",
      {
        status: "todo",
        startBlocker: "no_push",
        productId: "product-a",
        run: null,
      },
    ],
    [
      "no mark",
      { status: "todo", startBlocker: null, productId: "product-a", run: null },
    ],
    [
      "no product",
      {
        status: "todo",
        startBlocker: "ci_exposure",
        productId: null,
        run: null,
      },
    ],
    [
      "a running item",
      {
        status: "running",
        startBlocker: "ci_exposure",
        productId: "product-a",
        run: null,
      },
    ],
  ] as const)("leads nowhere (%s)", (_case, item) => {
    expect(ciSettingsProductId(item)).toBeNull();
  });

  test("leads a pause by the CI exposure check to its product", () => {
    expect(
      ciSettingsProductId({
        status: "paused",
        startBlocker: null,
        productId: "product-a",
        run: { pauseReason: "ci_exposure" },
      }),
    ).toBe("product-a");
  });

  test.each([
    [
      "another mark first",
      {
        status: "paused",
        startBlocker: "no_push",
        productId: "product-a",
        run: { pauseReason: "ci_exposure" },
      },
    ],
    [
      "held CI files",
      {
        status: "paused",
        startBlocker: null,
        productId: "product-a",
        run: { pauseReason: "ci_files_changed" },
      },
    ],
  ] as const)("leads a CI pause nowhere (%s)", (_case, item) => {
    expect(ciSettingsProductId(item)).toBeNull();
  });
});
