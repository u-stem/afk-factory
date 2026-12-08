import { describe, expect, test } from "bun:test";

import {
  isProductPagePath,
  movesBetweenProductViews,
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
    ["attention tab", `/products/${ID}/attention`, true],
    ["auto tab", `/products/${ID}/auto`, true],
    ["held tab", `/products/${ID}/held`, true],
    ["done tab", `/products/${ID}/done`, true],
    ["trailing slash on the done tab", `/products/${ID}/done/`, true],
    ["another product's tab", `/products/${OTHER_ID}/attention`, false],
    ["another product's done tab", `/products/${OTHER_ID}/done`, false],
    ["all work items", "/", false],
  ])(
    "matches only that product's page and its settings (%s)",
    (_case, pathname, expected) => {
      expect(isProductPagePath(pathname, ID)).toBe(expected);
    },
  );
});

describe("movesBetweenProductViews", () => {
  test.each<[string, string | undefined, string, boolean]>([
    [
      "attention to auto",
      `/products/${ID}/attention`,
      `/products/${ID}/auto`,
      true,
    ],
    ["auto to done", `/products/${ID}/auto`, `/products/${ID}/done`, true],
    ["done to held", `/products/${ID}/done`, `/products/${ID}/held`, true],
    [
      "bare path to a tab",
      `/products/${ID}`,
      `/products/${ID}/attention`,
      true,
    ],
    [
      "trailing slashes",
      `/products/${ID}/auto/`,
      `/products/${ID}/done/`,
      true,
    ],
    ["same tab", `/products/${ID}/auto`, `/products/${ID}/auto/`, false],
    [
      "tab to settings",
      `/products/${ID}/auto`,
      `/products/${ID}/settings`,
      false,
    ],
    [
      "settings to a tab",
      `/products/${ID}/settings`,
      `/products/${ID}/auto`,
      false,
    ],
    [
      "another product",
      `/products/${ID}/auto`,
      `/products/${OTHER_ID}/auto`,
      false,
    ],
    ["all work items", `/products/${ID}/auto`, "/auto", false],
    ["first load", undefined, `/products/${ID}/auto`, false],
  ])(
    "is true only between the tabs of that product's page (%s)",
    (_case, from, to, expected) => {
      expect(movesBetweenProductViews(from, to, ID)).toBe(expected);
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
    ["auto tab", `/products/${ID}/auto`, "日記"],
    ["done tab", `/products/${ID}/done`, "日記"],
    ["done tab with more rows", `/products/${ID}/done?limit=100`, "日記"],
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
