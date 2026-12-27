import { describe, expect, test } from "bun:test";

import {
  isProductPagePath,
  productScreenTitle,
} from "@/client/features/products/lib/product-page-path";

const ID = "4f1c2a9e-0000-4000-8000-000000000001";
const OTHER_ID = "4f1c2a9e-0000-4000-8000-000000000002";

describe("isProductPagePath", () => {
  test.each<[string, string, boolean]>([
    ["product page", `/products/${ID}`, true],
    ["settings", `/products/${ID}/settings`, true],
    ["trailing slash", `/products/${ID}/`, true],
    ["trailing slash on settings", `/products/${ID}/settings/`, true],
    ["another product", `/products/${OTHER_ID}`, false],
    ["another product's settings", `/products/${OTHER_ID}/settings`, false],
    ["history", `/products/${ID}/history`, true],
    ["trailing slash on the history", `/products/${ID}/history/`, true],
    ["another product's history", `/products/${OTHER_ID}/history`, false],
    ["all work items", "/", false],
  ])(
    "matches only that product's page and its settings (%s)",
    (_case, pathname, expected) => {
      expect(isProductPagePath(pathname, ID)).toBe(expected);
    },
  );
});

describe("productScreenTitle", () => {
  const PRODUCTS = [
    { id: ID, name: "日記" },
    { id: OTHER_ID, name: "blog" },
  ];

  test.each<[string, string, string | undefined]>([
    ["product page", `/products/${ID}`, "日記"],
    ["history", `/products/${ID}/history`, "日記の履歴"],
    [
      "history with more rows",
      `/products/${ID}/history?limit=100`,
      "日記の履歴",
    ],
    [
      "another product's history",
      `/products/${OTHER_ID}/history`,
      "blog の履歴",
    ],
    ["trailing slash", `/products/${ID}/`, "日記"],
    ["settings", `/products/${ID}/settings`, "日記の設定"],
    ["another product", `/products/${OTHER_ID}`, "blog"],
    [
      "another product's settings",
      `/products/${OTHER_ID}/settings`,
      "blog の設定",
    ],
    ["a product no longer listed", "/products/0190-gone", undefined],
    ["all work items", "/", undefined],
    ["a work item", "/items/0190-item", undefined],
  ])(
    "names a product's screens after its current name (%s)",
    (_case, href, expected) => {
      expect(productScreenTitle(href, PRODUCTS)).toBe(expected);
    },
  );
});
