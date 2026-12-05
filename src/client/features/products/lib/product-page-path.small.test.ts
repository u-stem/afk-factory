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
    ["done view", `/products/${ID}/done`, true],
    ["trailing slash on the done view", `/products/${ID}/done/`, true],
    ["another product's done view", `/products/${OTHER_ID}/done`, false],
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
    ["unfinished to done", `/products/${ID}`, `/products/${ID}/done`, true],
    ["done to unfinished", `/products/${ID}/done`, `/products/${ID}`, true],
    ["trailing slashes", `/products/${ID}/`, `/products/${ID}/done/`, true],
    ["same view", `/products/${ID}`, `/products/${ID}/`, false],
    ["page to settings", `/products/${ID}`, `/products/${ID}/settings`, false],
    ["settings to page", `/products/${ID}/settings`, `/products/${ID}`, false],
    [
      "settings to the done view",
      `/products/${ID}/settings`,
      `/products/${ID}/done`,
      false,
    ],
    ["another product", `/products/${ID}`, `/products/${OTHER_ID}`, false],
    ["all work items", `/products/${ID}`, "/", false],
    ["first load", undefined, `/products/${ID}`, false],
  ])(
    "is true only between the two views of that product's page (%s)",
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
    ["done view", `/products/${ID}/done`, "日記"],
    ["done view with more rows", `/products/${ID}/done?limit=100`, "日記"],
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
