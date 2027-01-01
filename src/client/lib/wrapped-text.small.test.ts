import { describe, expect, test } from "bun:test";

import {
  breakAfterPathSlashes,
  splitAfterHyphens,
  splitKeptParts,
  type TextPart,
} from "@/client/lib/wrapped-text";

const loose = (text: string): TextPart => ({ text, keepTogether: false });
const kept = (text: string): TextPart => ({ text, keepTogether: true });

describe("splitKeptParts", () => {
  test.each<[string, string, readonly TextPart[]]>([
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
      "a middle dot and the character after it",
      "· 承認した",
      [kept("· 承"), loose("認した")],
    ],
    [
      "a middle dot after a phrase and the number after it",
      "件 · 12月",
      [loose("件 "), kept("· 12月")],
    ],
    [
      "a surrogate pair after a middle dot",
      "· 🔴 失敗",
      [kept("· 🔴"), loose(" 失敗")],
    ],
    ["an opening bracket before Japanese", "とき（人が", [loose("とき（人が")]],
    ["a surrogate pair", "𠮷/x", [loose("𠮷"), kept("/x")]],
    ["touching runs", "ab-cd-ef", [loose("a"), kept("b-cd-e"), loose("f")]],
    [
      "a short dense path",
      "src/a/b/c/d.ts",
      [loose("sr"), kept("c/a/b/c/d.t"), loose("s")],
    ],
    ["single letters between slashes", "a/b/c/d/e", [kept("a/b/c/d/e")]],
    [
      "a decomposed accent on a letter after the kept part",
      "a/bé",
      [kept("a/b"), loose("é")],
    ],
    ["a decomposed accent on the last letter", "a/b́", [kept("a/b́")]],
    ["a decomposed accent between symbol runs", "a/b́/c", [kept("a/b́/c")]],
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
    [
      "an ASCII bracket next to Latin letters",
      "使う(owner/name)。",
      [
        loose("使う"),
        kept("(o"),
        loose("wne"),
        kept("r/n"),
        loose("am"),
        kept("e)"),
        loose("。"),
      ],
    ],
    [
      "a full-width opening bracket before a Latin word",
      "とき（claude や",
      [loose("とき"), kept("（c"), loose("laude や")],
    ],
    [
      "a surrogate pair at the longest length to keep",
      "a-b-c-d-e· 🔴",
      [kept("a-b-c-d-e· 🔴")],
    ],
    [
      "a surrogate pair left after the longest length to keep",
      "a-b-c-d-e-· 🔴",
      [kept("a-b-c-d-e-· "), loose("🔴")],
    ],
    [
      "a decomposed accent at the longest length to keep",
      "(a/b/c/d/e/f\u0301/g",
      [kept("(a/b/c/d/e/f\u0301"), loose("/g")],
    ],
    [
      "a decomposed accent left after the longest length to keep",
      "a/b/c/d/e/f/g\u0301/h",
      [kept("a/b/c/d/e/f/"), loose("g\u0301"), kept("/h")],
    ],
    [
      "a space between Latin and Japanese text",
      "owner です",
      [loose("owner です")],
    ],
    ["no symbols or spaces", "GitHubの", [loose("GitHubの")]],
    ["empty", "", []],
  ])(
    "keeps the letters around ASCII symbols together (%s)",
    (_name, phrase, expected) => {
      expect(splitKeptParts(phrase)).toEqual(expected);
    },
  );

  test.each<[string, string, readonly TextPart[]]>([
    [
      "a counter",
      "全部で12件あります",
      [loose("全部で1"), kept("2件"), loose("あります")],
    ],
    ["a counter of two letters", "3時間ごと", [kept("3時間"), loose("ごと")]],
    ["an ordinal", "2番目の", [kept("2番目"), loose("の")]],
    [
      "a counter in katakana",
      "変更12ファイル",
      [loose("変更1"), kept("2ファイル")],
    ],
    ["a counter of mixed letters", "100ミリ秒", [loose("10"), kept("0ミリ秒")]],
    ["a length of time", "5日間の", [kept("5日間"), loose("の")]],
    ["a counter with a small ke", "3ヶ月の", [kept("3ヶ月"), loose("の")]],
    ["a decimal", "1.5倍", [kept("1.5倍")]],
    ["a grouped number", "1,234人", [kept("1,2"), loose("3"), kept("4人")]],
    ["the parts of a date", "1月15日", [kept("1月"), loose("1"), kept("5日")]],
    ["a number that ends a name", "AFK-17は", [loose("AF"), kept("K-17は")]],
    ["a number before a Latin word", "3 files", [loose("3 files")]],
    ["a number before a full stop", "残りは3。", [loose("残りは3。")]],
  ])(
    "keeps a number together with the word that counts (%s)",
    (_name, text, expected) => {
      expect(splitKeptParts(text)).toEqual(expected);
    },
  );
});

describe("splitAfterHyphens", () => {
  test.each<[string, string, readonly string[]]>([
    ["one hyphen", "store-docs", ["store-", "docs"]],
    ["several hyphens", "a-b-c", ["a-", "b-", "c"]],
    ["a run of hyphens", "--flag", ["-", "-", "flag"]],
    ["only hyphens", "--", ["-", "-"]],
  ])("splits after each hyphen (%s)", (_name, text, expected) => {
    expect(splitAfterHyphens(text)).toEqual(expected);
  });

  test.each([
    ["no hyphen", "config.json"],
    ["a trailing hyphen", "a-"],
  ])("keeps the text whole (%s)", (_name, text) => {
    expect(splitAfterHyphens(text)).toEqual([text]);
  });
});

describe("breakAfterPathSlashes", () => {
  test.each<[string, string, readonly string[]]>([
    [
      "a path",
      ".afktory/config.json がありません",
      [".afktory/", "config.json がありません"],
    ],
    ["several slashes", "a/b/c", ["a/", "b/", "c"]],
    ["a double slash", "https://x", ["https://", "x"]],
  ])("breaks after each slash inside a path (%s)", (_name, text, expected) => {
    expect(breakAfterPathSlashes(text)).toEqual(expected);
  });

  test.each([
    ["no slash", "30分で無効に"],
    ["a slash before a space", "src/ を"],
    ["a slash at the end", "src/"],
    ["a slash before Japanese", "a/あ"],
  ])("keeps a text without a path whole (%s)", (_name, text) => {
    expect(breakAfterPathSlashes(text)).toEqual([text]);
  });
});
