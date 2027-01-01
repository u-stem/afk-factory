import { describe, expect, test } from "bun:test";

import { needsBreakMark, splitPhrases } from "@/client/lib/phrases";

describe("splitPhrases", () => {
  test.each<[string, string, readonly string[]]>([
    [
      "a sentence",
      "この期間に予期しない停止はありません。",
      ["この", "期間に", "予期しない", "停止は", "ありません。"],
    ],
    ["empty", "", []],
  ])("splits the text into phrases (%s)", (_name, text, expected) => {
    expect(splitPhrases(text)).toEqual(expected);
  });

  test("does not split what must stay together", () => {
    // モデルだけでは、`?` の後で分かれる。
    const text =
      "https://github.com/acme/blog-web/issues/1234?tab=readme-ov を直す";

    expect(splitPhrases(text)).toEqual([
      "https://github.com/acme/blog-web/issues/1234?tab=readme-ov を",
      "直す",
    ]);
  });
});

describe("needsBreakMark", () => {
  test.each([
    ["a word", "期間に", true],
    ["a space", " を直す", false],
    ["an ASCII closing bracket", ")。", false],
  ])("answers for a phrase that starts with %s", (_name, phrase, needed) => {
    expect(needsBreakMark(phrase)).toBe(needed);
  });
});
