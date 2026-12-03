import { describe, expect, test } from "bun:test";

import {
  type PhrasePart,
  splitKeptTogether,
  splitPhrases,
} from "@/client/lib/phrases";

describe("splitPhrases", () => {
  test.each<[string, string, readonly string[]]>([
    ["japanese", "30 分で無効にする。", ["30 分で", "無効に", "する。"]],
    ["empty", "", []],
    ["latin", "hello world", ["hello world"]],
  ])("splits the text into phrases (%s)", (_name, text, expected) => {
    expect(splitPhrases(text)).toEqual(expected);
  });
});

describe("splitKeptTogether", () => {
  test.each<[string, string, readonly PhrasePart[]]>([
    [
      "a run with symbols",
      "acme/blog-webを",
      [{ text: "acme/blog-webを", keepTogether: true }],
    ],
    [
      "runs between spaces",
      "see a/b now",
      [
        { text: "see ", keepTogether: false },
        { text: "a/b", keepTogether: true },
        { text: " now", keepTogether: false },
      ],
    ],
    [
      "a symbol before a space",
      "例: acme",
      [
        { text: "例:", keepTogether: true },
        { text: " acme", keepTogether: false },
      ],
    ],
    ["no symbols", "GitHub の", [{ text: "GitHub の", keepTogether: false }]],
    ["empty", "", []],
  ])(
    "keeps a run with ASCII symbols together (%s)",
    (_name, phrase, expected) => {
      expect(splitKeptTogether(phrase)).toEqual(expected);
    },
  );
});
