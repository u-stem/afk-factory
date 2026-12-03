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

  test("splits a long ASCII text without symbols", () => {
    // 記号を含む並びの探し方が、長さの2乗で遅くならないことを確かめる。時間は測らない(負荷で揺れるため)。
    const text = "a".repeat(10_000);

    expect(splitPhrases(text)).toEqual([text]);
  });

  test("does not split a run with ASCII symbols", () => {
    // モデルだけでは、`?` の後で分かれる。
    const text =
      "https://github.com/acme/blog-web/issues/1234?tab=readme-ov を直す";

    expect(splitPhrases(text)).toEqual([
      "https://github.com/acme/blog-web/issues/1234?tab=readme-ov を",
      "直す",
    ]);
  });
});

const loose = (text: string): PhrasePart => ({ text, keepTogether: false });
const kept = (text: string): PhrasePart => ({ text, keepTogether: true });

describe("splitKeptTogether", () => {
  test.each<[string, string, readonly PhrasePart[]]>([
    [
      "a run with symbols",
      "acme/blog-webを",
      [loose("acm"), kept("e/b"), loose("lo"), kept("g-w"), loose("ebを")],
    ],
    [
      "runs between spaces",
      "see a/b now",
      [loose("see "), kept("a/b"), loose(" now")],
    ],
    ["consecutive symbols", "ssh://x", [loose("ss"), kept("h://x")]],
    ["a symbol without letters around it", "例: acme", [loose("例: acme")]],
    [
      "full-width punctuation",
      "設定（owner/name）を、使う",
      [loose("設定（owne"), kept("r/n"), loose("ame）を、使う")],
    ],
    ["a surrogate pair", "𠮷/x", [loose("𠮷"), kept("/x")]],
    ["touching runs", "ab-cd-ef", [loose("a"), kept("b-cd-e"), loose("f")]],
    [
      "a short dense path",
      "src/a/b/c/d.ts",
      [loose("sr"), kept("c/a/b/c/d.t"), loose("s")],
    ],
    ["single letters between slashes", "a/b/c/d/e", [kept("a/b/c/d/e")]],
    ["touching brackets", "(a)(b)(c)(d)", [kept("(a)(b)(c)(d)")]],
    [
      "a long run of dashes",
      `区切り: ${"-".repeat(64)}`,
      [
        loose("区切り: "),
        ...[1, 2, 3, 4].flatMap(() => [kept("-".repeat(12)), loose("-")]),
        kept("-".repeat(12)),
      ],
    ],
    [
      "a long dense path",
      "a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/u/v/w/x/y/z",
      [
        kept("a/b/c/d/e/f/"),
        loose("g"),
        kept("/h/i/j/k/l/m"),
        loose("/"),
        kept("n/o/p/q/r/s/"),
        loose("t"),
        kept("/u/v/w/x/y/z"),
      ],
    ],
    ["no symbols", "GitHub の", [loose("GitHub の")]],
    ["empty", "", []],
  ])(
    "keeps the letters around ASCII symbols together (%s)",
    (_name, phrase, expected) => {
      expect(splitKeptTogether(phrase)).toEqual(expected);
    },
  );
});
