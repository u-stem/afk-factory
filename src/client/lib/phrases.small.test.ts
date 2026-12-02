import { describe, expect, test } from "bun:test";

import { splitPhrases } from "@/client/lib/phrases";

describe("splitPhrases", () => {
  test.each<[string, string, readonly string[]]>([
    ["japanese", "30 分で無効にする。", ["30 分で", "無効に", "する。"]],
    ["empty", "", []],
    ["latin", "hello world", ["hello world"]],
  ])("splits the text into phrases (%s)", (_name, text, expected) => {
    expect(splitPhrases(text)).toEqual(expected);
  });
});
