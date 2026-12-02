import { describe, expect, test } from "bun:test";

import { productInitial } from "@/client/lib/product-initial";

describe("productInitial", () => {
  test.each([
    ["Japanese", "ブログ", "ブ"],
    ["lower case kept", "afk-factory", "a"],
    ["flag made of two code points", "🇯🇵 旅行", "🇯🇵"],
  ])("returns the first letter of the name (%s)", (_case, name, initial) => {
    const letter = productInitial(name);

    expect(letter).toBe(initial);
  });

  test("returns an empty string for an empty name", () => {
    const letter = productInitial("");

    expect(letter).toBe("");
  });
});
