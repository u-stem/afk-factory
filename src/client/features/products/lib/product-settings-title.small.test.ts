import { describe, expect, test } from "bun:test";

import { productSettingsTitle } from "@/client/features/products/lib/product-settings-title";

describe("productSettingsTitle", () => {
  test.each<[string, string, string]>([
    ["Japanese name", "ブログ", "ブログの設定"],
    ["ASCII name with a hyphen", "afk-factory", "afk-factory の設定"],
    ["name ending with a digit", "Store 2", "Store 2 の設定"],
    ["Japanese followed by an ASCII letter", "ストアv2", "ストアv2 の設定"],
    ["full-width closing parenthesis", "ストア（旧）", "ストア（旧）の設定"],
    ["ASCII closing parenthesis", "Store (old)", "Store (old)の設定"],
    ["trailing hyphen", "store-", "store-の設定"],
  ])("%s", (_label, name, expected) => {
    expect(productSettingsTitle(name)).toBe(expected);
  });
});
