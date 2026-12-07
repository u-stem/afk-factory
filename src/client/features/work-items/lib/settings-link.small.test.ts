import { describe, expect, test } from "bun:test";

import { settingsProductId } from "@/client/features/work-items/lib/settings-link";

describe("settingsProductId", () => {
  test.each([["todo"], ["paused"]] as const)(
    "leads a CI-marked item to its product (%s)",
    (status) => {
      expect(
        settingsProductId({
          status,
          startBlocker: "ci_exposure",
          productId: "product-a",
          run: null,
        }),
      ).toBe("product-a");
    },
  );

  test("leads a todo item whose config draft awaits approval to its product", () => {
    expect(
      settingsProductId({
        status: "todo",
        startBlocker: "config_awaiting_approval",
        productId: "product-a",
        run: null,
      }),
    ).toBe("product-a");
  });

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
    expect(settingsProductId(item)).toBeNull();
  });

  test("leads a pause by the CI exposure check to its product", () => {
    expect(
      settingsProductId({
        status: "paused",
        startBlocker: null,
        productId: "product-a",
        run: { pauseReason: "ci_exposure", resumeRequested: false },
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
        run: { pauseReason: "ci_exposure", resumeRequested: false },
      },
    ],
    [
      "held CI files",
      {
        status: "paused",
        startBlocker: null,
        productId: "product-a",
        run: { pauseReason: "ci_files_changed", resumeRequested: false },
      },
    ],
    [
      "a requested resume",
      {
        status: "paused",
        startBlocker: null,
        productId: "product-a",
        run: { pauseReason: "ci_exposure", resumeRequested: true },
      },
    ],
  ] as const)("leads a CI pause nowhere (%s)", (_case, item) => {
    expect(settingsProductId(item)).toBeNull();
  });
});
