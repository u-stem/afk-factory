import { describe, expect, test } from "bun:test";

import {
  deletedMessage,
  deletionDestination,
  restoredFocus,
  restoreFailureMessage,
  type RestoreScreen,
} from "@/client/features/work-items/lib/deletion";

describe("deletedMessage", () => {
  test("quotes the deleted item and keeps the verb apart", () => {
    expect(deletedMessage("Fix the bug")).toEqual({
      quoted: "Fix the bug",
      after: "を削除しました",
    });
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
  test.each<
    [string, RestoreScreen, string | null, boolean, "row" | "heading" | "keep"]
  >([
    [
      "the overall unfinished view",
      { kind: "all", view: "unfinished" },
      "product-blog",
      false,
      "row",
    ],
    [
      "the overall done view",
      { kind: "all", view: "done" },
      "product-blog",
      true,
      "row",
    ],
    [
      "the unfinished view of its product",
      { kind: "product", productId: "product-blog", view: "unfinished" },
      "product-blog",
      false,
      "row",
    ],
    [
      "the done view of its product",
      { kind: "product", productId: "product-blog", view: "done" },
      "product-blog",
      true,
      "row",
    ],
    [
      "the page of another product",
      { kind: "product", productId: "product-notes", view: "unfinished" },
      "product-blog",
      false,
      "heading",
    ],
    [
      "a product page for an undecided item",
      { kind: "product", productId: "product-notes", view: "unfinished" },
      null,
      false,
      "heading",
    ],
    [
      "the done view for an unfinished item",
      { kind: "all", view: "done" },
      "product-blog",
      false,
      "heading",
    ],
    [
      "the unfinished view of its product for a finished item",
      { kind: "product", productId: "product-blog", view: "unfinished" },
      "product-blog",
      true,
      "heading",
    ],
    [
      "a screen without the list",
      { kind: "other" },
      "product-blog",
      false,
      "keep",
    ],
  ])(
    "decides where focus goes on %s",
    (_case, screen, productId, finished, expected) => {
      expect(restoredFocus(screen, { productId, finished })).toBe(expected);
    },
  );
});

describe("deletionDestination", () => {
  test.each([
    ["the overall unfinished view", "/", false, "/"],
    [
      "the overall done view with its count",
      "/done?limit=100",
      true,
      "/done?limit=100",
    ],
    ["a product's unfinished view", "/products/p-1", false, "/products/p-1"],
    [
      "a product's unfinished view with a slash",
      "/products/p-1/",
      false,
      "/products/p-1/",
    ],
    ["a product's done view", "/products/p-1/done", true, "/products/p-1/done"],
  ])(
    "returns to the list it came from (%s)",
    (_case, backHref, finished, expected) => {
      expect(deletionDestination(backHref, finished)).toBe(expected);
    },
  );

  test.each([
    ["settings, unfinished item", "/settings", false, "/"],
    [
      "product settings, finished item",
      "/products/p-1/settings",
      true,
      "/done",
    ],
    ["another item, finished item", "/items/i-2", true, "/done"],
  ])(
    "falls back to the view that lists the item (%s)",
    (_case, backHref, finished, expected) => {
      expect(deletionDestination(backHref, finished)).toBe(expected);
    },
  );
});
