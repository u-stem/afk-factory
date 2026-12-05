import { describe, expect, test } from "bun:test";

import { isProductPagePath } from "@/client/features/products/lib/product-page-path";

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
