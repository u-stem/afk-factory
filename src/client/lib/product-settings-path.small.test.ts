import { describe, expect, test } from "bun:test";

import {
  parseSettingsRepository,
  productSettingsPath,
} from "@/client/lib/product-settings-path";

describe("productSettingsPath", () => {
  test("opens the settings of the product", () => {
    expect(productSettingsPath("product-a", null)).toBe(
      "/products/product-a/settings",
    );
  });

  test("names the repository whose row takes the focus", () => {
    expect(productSettingsPath("product-a", "acme/web")).toBe(
      "/products/product-a/settings?repository=acme%2Fweb",
    );
  });

  test("escapes the product id", () => {
    expect(productSettingsPath("a b", null)).toBe("/products/a%20b/settings");
  });
});

describe("parseSettingsRepository", () => {
  test("keeps a repository name", () => {
    expect(parseSettingsRepository("acme/web")).toBe("acme/web");
  });

  test.each([
    ["an empty string", ""],
    ["a number the router parsed", 12],
    ["nothing", undefined],
    ["an object", { name: "web" }],
  ])("drops %s", (_case, value) => {
    expect(parseSettingsRepository(value)).toBeUndefined();
  });
});
