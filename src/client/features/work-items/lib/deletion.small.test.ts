import { describe, expect, test } from "bun:test";

import {
  deletedMessage,
  deletionDestination,
  restoredFocus,
  restoreFailureMessage,
  type RestoreScreen,
} from "@/client/features/work-items/lib/deletion";
import type { ListTab } from "@/client/lib/list-tabs";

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
    [string, RestoreScreen, string | null, ListTab, "row" | "heading" | "keep"]
  >([
    [
      "the overall tab of the item",
      { kind: "all", tab: "attention" },
      "product-blog",
      "attention",
      "row",
    ],
    [
      "the overall done tab for a finished item",
      { kind: "all", tab: "done" },
      "product-blog",
      "done",
      "row",
    ],
    [
      "the tab of the item in its product",
      { kind: "product", productId: "product-blog", tab: "held" },
      "product-blog",
      "held",
      "row",
    ],
    [
      "the page of another product",
      { kind: "product", productId: "product-notes", tab: "auto" },
      "product-blog",
      "auto",
      "heading",
    ],
    [
      "a product page for an undecided item",
      { kind: "product", productId: "product-notes", tab: "auto" },
      null,
      "auto",
      "heading",
    ],
    [
      "another tab for the item",
      { kind: "all", tab: "done" },
      "product-blog",
      "auto",
      "heading",
    ],
    [
      "another tab of its product for the item",
      { kind: "product", productId: "product-blog", tab: "attention" },
      "product-blog",
      "held",
      "heading",
    ],
    [
      "a screen without the list",
      { kind: "other" },
      "product-blog",
      "auto",
      "keep",
    ],
  ])(
    "decides where focus goes on %s",
    (_case, screen, productId, tab, expected) => {
      expect(restoredFocus(screen, { productId, tab })).toBe(expected);
    },
  );
});

describe("deletionDestination", () => {
  test.each<[string, string, ListTab, string]>([
    ["the overall bare path", "/", "auto", "/"],
    ["the overall attention tab", "/attention", "auto", "/attention"],
    [
      "the overall done tab with its count",
      "/done?limit=100",
      "done",
      "/done?limit=100",
    ],
    ["a product's bare path", "/products/p-1", "auto", "/products/p-1"],
    [
      "a product's bare path with a slash",
      "/products/p-1/",
      "auto",
      "/products/p-1/",
    ],
    [
      "a product's held tab",
      "/products/p-1/held",
      "held",
      "/products/p-1/held",
    ],
    [
      "a product's done tab",
      "/products/p-1/done",
      "done",
      "/products/p-1/done",
    ],
  ])(
    "returns to the list it came from (%s)",
    (_case, backHref, tab, expected) => {
      expect(deletionDestination(backHref, tab)).toBe(expected);
    },
  );

  test.each<[string, string, ListTab, string]>([
    ["settings, an item to attend to", "/settings", "attention", "/attention"],
    ["settings, an automatic item", "/settings", "auto", "/auto"],
    [
      "product settings, a held item",
      "/products/p-1/settings",
      "held",
      "/held",
    ],
    [
      "product settings, a finished item",
      "/products/p-1/settings",
      "done",
      "/done",
    ],
    ["another item, a finished item", "/items/i-2", "done", "/done"],
  ])(
    "falls back to the tab that lists the item (%s)",
    (_case, backHref, tab, expected) => {
      expect(deletionDestination(backHref, tab)).toBe(expected);
    },
  );
});
