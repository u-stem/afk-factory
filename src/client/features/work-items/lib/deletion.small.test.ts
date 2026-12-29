import { describe, expect, test } from "bun:test";

import {
  deletedMessage,
  deletionDestination,
  restoredFocus,
  restoreFailureMessage,
  type RestoreScreen,
} from "@/client/features/work-items/lib/deletion";
import type { ListView } from "@/client/lib/list-paths";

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
    ["not_found", "このタスクは見つかりません。"],
    ["network", "元に戻せませんでした。もう一度試してください。"],
    ["server", "元に戻せませんでした。もう一度試してください。"],
  ] as const)("explains the failure (%s)", (reason, expected) => {
    expect(restoreFailureMessage(reason)).toBe(expected);
  });
});

describe("restoredFocus", () => {
  test.each<
    [string, RestoreScreen, string | null, ListView, "row" | "heading" | "keep"]
  >([
    [
      "the overall list for an open item",
      { kind: "all", view: "open" },
      "product-blog",
      "open",
      "row",
    ],
    [
      "the overall history for a finished item",
      { kind: "all", view: "history" },
      "product-blog",
      "history",
      "row",
    ],
    [
      "the list of the item's product",
      { kind: "product", productId: "product-blog", view: "open" },
      "product-blog",
      "open",
      "row",
    ],
    [
      "the page of another product",
      { kind: "product", productId: "product-notes", view: "open" },
      "product-blog",
      "open",
      "heading",
    ],
    [
      "a product page for an undecided item",
      { kind: "product", productId: "product-notes", view: "open" },
      null,
      "open",
      "heading",
    ],
    [
      "the history for an open item",
      { kind: "all", view: "history" },
      "product-blog",
      "open",
      "heading",
    ],
    [
      "a screen without the list",
      { kind: "other" },
      "product-blog",
      "open",
      "keep",
    ],
  ])(
    "decides where focus goes on %s",
    (_case, screen, productId, view, expected) => {
      expect(restoredFocus(screen, { productId, view })).toBe(expected);
    },
  );
});

describe("deletionDestination", () => {
  test.each<[string, string, ListView]>([
    ["the overall list", "/", "open"],
    ["the overall history with its count", "/history?limit=100", "history"],
    ["a product's list", "/products/p-1", "open"],
    ["a product's list with a slash", "/products/p-1/", "open"],
    ["a product's history", "/products/p-1/history", "history"],
  ])("returns to the list it came from (%s)", (_case, backHref, view) => {
    expect(deletionDestination(backHref, view)).toBe(backHref);
  });

  test.each<[string, string, ListView, string]>([
    ["settings, an open item", "/settings", "open", "/"],
    [
      "product settings, a finished item",
      "/products/p-1/settings",
      "history",
      "/history",
    ],
    ["another item, a finished item", "/items/i-2", "history", "/history"],
  ])(
    "falls back to the screen that lists the item (%s)",
    (_case, backHref, view, expected) => {
      expect(deletionDestination(backHref, view)).toBe(expected);
    },
  );
});
