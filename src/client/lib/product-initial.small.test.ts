import { describe, expect, test } from "bun:test";

import { productInitial } from "@/client/lib/product-initial";

describe("productInitial", () => {
  test.each([
    ["Latin lower case", "afk-factory", "A"],
    ["Latin upper case", "Blog", "B"],
    ["digit", "3d-viewer", "3"],
    ["kana", "ブログ", "ブ"],
    ["kanji", "日記", "日"],
    ["leading symbol", "#general", "#"],
    ["flag made of two code points", "🇯🇵 旅行", "🇯🇵"],
    ["kanji outside the basic plane", "𠮷野家", "𠮷"],
    [
      "letter with a combining mark",
      `${String.fromCodePoint(0x65, 0x301)}cole`,
      String.fromCodePoint(0x45, 0x301),
    ],
    ["letter whose capital is two letters", "ßtraße", "ß"],
  ])(
    "shows the first letter of the name, in capitals when it has one (%s)",
    (_case, name, initial) => {
      const letter = productInitial(name);

      expect(letter).toBe(initial);
    },
  );

  test("returns an empty string for an empty name", () => {
    const letter = productInitial("");

    expect(letter).toBe("");
  });
});
