import { describe, expect, test } from "bun:test";

import {
  deletedMessage,
  restoredFocus,
  restoreFailureMessage,
  type RestoreScreen,
} from "@/client/features/work-items/lib/deletion";

describe("deletedMessage", () => {
  test("names the deleted item", () => {
    expect(deletedMessage("Fix the bug")).toBe("「Fix the bug」を削除しました");
  });
});

describe("restoreFailureMessage", () => {
  test.each([
    ["not_found", "この項目は見つかりません。"],
    ["network", "元に戻せませんでした。もう一度お試しください。"],
    ["server", "元に戻せませんでした。もう一度お試しください。"],
  ] as const)("explains the failure (%s)", (reason, expected) => {
    expect(restoreFailureMessage(reason)).toBe(expected);
  });
});

describe("restoredFocus", () => {
  test.each<[string, RestoreScreen, string | null, "row" | "heading" | "keep"]>(
    [
      ["the overall list", { kind: "all" }, "product-blog", "row"],
      [
        "the page of its product",
        { kind: "product", productId: "product-blog" },
        "product-blog",
        "row",
      ],
      [
        "the page of another product",
        { kind: "product", productId: "product-notes" },
        "product-blog",
        "heading",
      ],
      [
        "a product page for an undecided item",
        { kind: "product", productId: "product-notes" },
        null,
        "heading",
      ],
      ["a screen without the list", { kind: "other" }, "product-blog", "keep"],
    ],
  )("decides where focus goes on %s", (_case, screen, productId, expected) => {
    expect(restoredFocus(screen, productId)).toBe(expected);
  });
});
