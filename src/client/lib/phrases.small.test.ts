import { describe, expect, test } from "bun:test";

import {
  breakAfterPathSlashes,
  keepTogetherClassName,
  type PhraseEdges,
  type PhrasePart,
  splitAfterHyphens,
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

  test("keeps an ASCII closing bracket and the full stop with the phrase before them", () => {
    expect(splitPhrases("価格で並べるか(セール後の価格を勧める)。")).toEqual([
      "価格で",
      "並べるか",
      "(セール後の",
      "価格を",
      "勧める)。",
    ]);
  });

  test("keeps a label with its number, and a middle dot with the label after it", () => {
    expect(
      splitPhrases("確認できなかった: 12件 · 実行できなかった: 1件"),
    ).toEqual(["確認できなかった: 12件 · 実行できなかった: 1件"]);
  });

  test("splits a long ASCII text without symbols", () => {
    // 記号を含む並びの探し方が、長さの2乗で遅くならないことを確かめる。時間は測らない(負荷で揺れるため)。
    const text = "a".repeat(10_000);

    expect(splitPhrases(text)).toEqual([text]);
  });

  test.each<[string, string, PhraseEdges, readonly string[]]>([
    [
      "Latin text before",
      " を実行します",
      { before: "t" },
      [" を", "実行します"],
    ],
    ["Latin text after", "設定は ", { after: "b" }, ["設定は "]],
    ["no text around", "設定は ", {}, ["設定は", " "]],
    ["a symbol run after", "設定は ", { after: "/path" }, ["設定は", " "]],
  ])(
    "does not split a single space at the edge from the text around it (%s)",
    (_name, text, edges, expected) => {
      expect(splitPhrases(text, edges)).toEqual(expected);
    },
  );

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
      "an opening bracket and the letter after it",
      "(セール後の",
      [kept("(セ"), loose("ール後の")],
    ],
    [
      "an opening angle bracket and the letter after it",
      "名前 <アドレス>",
      [loose("名"), kept("前 <ア"), loose("ドレス>")],
    ],
    ["a less-than sign with spaces", "a < b", [loose("a < b")]],
    [
      "a closing bracket and the full stop after a Japanese letter",
      "勧める)。",
      [loose("勧め"), kept("る)。")],
    ],
    [
      "a middle dot and the character after it",
      "· 承認した",
      [kept("· 承"), loose("認した")],
    ],
    [
      "a middle dot after a phrase and the digit after it",
      "件 · 12月",
      [loose("件 "), kept("· 1"), loose("2月")],
    ],
    [
      "a colon with a number and the character before it",
      "追加した: 12件",
      [loose("追加し"), kept("た: 12"), loose("件")],
    ],
    [
      "a long number after a colon",
      "合計: 123456件",
      [loose("合"), kept("計: 1234"), loose("56件")],
    ],
    [
      "a surrogate pair before a colon with a number",
      "🔴: 3件",
      [kept("🔴: 3"), loose("件")],
    ],
    [
      "a colon with a number after a name in another element",
      ": 12件",
      [kept(": 12"), loose("件")],
    ],
    [
      "a surrogate pair at the longest length to keep",
      "a-b-c-d-e-f🔴: 3件",
      [kept("a-b-c-d-e-f🔴"), loose(":"), kept(" 3"), loose("件")],
    ],
    [
      "a surrogate pair after a middle dot",
      "· 🔴 失敗",
      [kept("· 🔴"), loose(" 失敗")],
    ],
    [
      "a surrogate pair in ASCII brackets",
      "(🔴失敗)",
      [kept("(🔴"), loose("失"), kept("敗)")],
    ],
    [
      "full-width punctuation",
      "設定（owner/name）を、使う",
      [
        loose("設定"),
        kept("（o"),
        loose("wne"),
        kept("r/n"),
        loose("ame）を、使う"),
      ],
    ],
    [
      "an opening bracket before a Latin word",
      "とき（claude や",
      [loose("とき"), kept("（c"), loose("laud"), kept("e や")],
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
    ["touching brackets", "(a)(b)(c)(d)", [kept("(a)(b)(c)(d)")]],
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
    ["no symbols or spaces", "GitHubの", [loose("GitHubの")]],
    ["empty", "", []],
  ])(
    "keeps the letters around ASCII symbols together (%s)",
    (_name, phrase, expected) => {
      expect(splitKeptTogether(phrase)).toEqual(expected);
    },
  );

  test.each<[string, string, readonly PhrasePart[]]>([
    [
      "a Latin word before Japanese",
      "owner です。",
      [loose("owne"), kept("r で"), loose("す。")],
    ],
    [
      "a Latin word between Japanese",
      "探す owner です。",
      [loose("探"), kept("す o"), loose("wne"), kept("r で"), loose("す。")],
    ],
    [
      "Latin words and Japanese in turn",
      "GitHub の branch は",
      [loose("GitHu"), kept("b の b"), loose("ranc"), kept("h は")],
    ],
    [
      "a space at the start of the phrase",
      " branch は",
      [loose(" branc"), kept("h は")],
    ],
    ["an abbreviation", "OS の設定", [loose("O"), kept("S の"), loose("設定")]],
    ["a number", "30 分で", [loose("3"), kept("0 分"), loose("で")]],
    [
      "a Latin word longer than a line",
      "Supercalifragilisticexpialidocious です。",
      [loose("Supercalifragilisticexpialidociou"), kept("s で"), loose("す。")],
    ],
    [
      "a run with symbols",
      "acme/x です",
      [loose("acm"), kept("e/x で"), loose("す")],
    ],
    ["a surrogate pair", "𠮷 a", [loose("𠮷 a")]],
    [
      "a decomposed voiced mark at the 12-character split",
      "a/b/c/d/e/ \u30ab\u3099です",
      [kept("a/b/c/d/e/ \u30ab\u3099"), loose("です")],
    ],
    [
      "a decomposed voiced mark on the character left at the 12-character split",
      "a/b/c/d/e/f \u30ab\u3099 g",
      [kept("a/b/c/d/e/f "), loose("\u30ab\u3099"), kept(" g")],
    ],
    ["two spaces", "owner  です", [loose("owner  です")]],
    ["Latin words only", "hello world", [loose("hello world")]],
    ["English with curly quotes", "the “quote” is", [loose("the “quote” is")]],
    [
      "English with an accented letter",
      "a café au lait",
      [loose("a café au lait")],
    ],
    ["English with a dash", "foo — bar", [loose("foo — bar")]],
    [
      "a decomposed voiced mark after the Japanese character",
      "file \u30ab\u3099です",
      [loose("fil"), kept("e \u30ab\u3099"), loose("です")],
    ],
    [
      "a decomposed voiced mark before the space",
      "\u30ab\u3099 file",
      [kept("\u30ab\u3099 f"), loose("ile")],
    ],
    [
      "a decomposed accent after the Latin character",
      "cafe\u0301 です",
      [loose("caf"), kept("e\u0301 で"), loose("す")],
    ],
    [
      "a variation selector after the Japanese character",
      "file 葛\ufe00です",
      [loose("fil"), kept("e 葛\ufe00"), loose("です")],
    ],
  ])(
    "keeps a single space between Latin and Japanese text together (%s)",
    (_name, phrase, expected) => {
      expect(splitKeptTogether(phrase)).toEqual(expected);
    },
  );

  test.each<[string, string, PhraseEdges, readonly PhrasePart[]]>([
    [
      "Latin text before the phrase",
      " を実行",
      { before: "t" },
      [kept(" を"), loose("実行")],
    ],
    [
      "Latin text after the phrase",
      "設定は ",
      { after: "b" },
      [loose("設定"), kept("は ")],
    ],
    [
      "Japanese text before the phrase",
      " foo",
      { before: "の" },
      [kept(" f"), loose("oo")],
    ],
    [
      "Japanese text after the phrase without a space",
      "設定は",
      { after: "b" },
      [loose("設定は")],
    ],
    ["no text around the phrase", " を実行", {}, [loose(" を実行")]],
    [
      "a decomposed accent at the end of the text before",
      " です",
      { before: "cafe\u0301" },
      [kept(" で"), loose("す")],
    ],
    [
      "a variation selector at the end of the text before",
      " foo",
      { before: "葛\ufe00" },
      [kept(" f"), loose("oo")],
    ],
    [
      "a symbol run before the phrase",
      " を実行",
      { before: "v1.2" },
      [loose(" を実行")],
    ],
    [
      "a symbol run after the phrase",
      "設定は ",
      { after: "/path" },
      [loose("設定は ")],
    ],
    [
      "a symbol run with a decomposed accent before the phrase",
      " を実行",
      { before: "v1.2́" },
      [loose(" を実行")],
    ],
    [
      "a symbol run kept as is before the phrase",
      " を呼ぶ",
      { before: "notify()", beforeKeptAsIs: true },
      [kept(" を"), loose("呼ぶ")],
    ],
    [
      "a symbol run kept as is after the phrase",
      "設定は ",
      { after: "--watch", afterKeptAsIs: true },
      [loose("設定"), kept("は ")],
    ],
  ])(
    "keeps a single space at the edge together with the text around it (%s)",
    (_name, phrase, edges, expected) => {
      expect(splitKeptTogether(phrase, edges)).toEqual(expected);
    },
  );
});

describe("keepTogetherClassName", () => {
  test.each([" を", " f", " で"])(
    "keeps a part that starts with a space with the text before it (%p)",
    (text) => {
      expect(keepTogetherClassName(text)).toBe(
        "whitespace-nowrap keep-with-previous",
      );
    },
  );

  test.each(["e/b", "r で", "は ", "1.2"])(
    "does not keep a part with the text before it unless it starts with a space (%p)",
    (text) => {
      expect(keepTogetherClassName(text)).toBe("whitespace-nowrap");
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
  test.each<[string, readonly string[], readonly string[]]>([
    [
      "a path",
      [".afktory/config.json がありません"],
      [".afktory/", "config.json がありません"],
    ],
    ["several slashes", ["a/b/c"], ["a/", "b/", "c"]],
    ["a double slash", ["https://x"], ["https://", "x"]],
    [
      "several phrases",
      ["設定の", "src/main.ts を"],
      ["設定の", "src/", "main.ts を"],
    ],
  ])(
    "breaks after each slash inside a path (%s)",
    (_name, phrases, expected) => {
      expect(breakAfterPathSlashes(phrases)).toEqual(expected);
    },
  );

  test.each<[string, readonly string[]]>([
    ["no slash", ["30 分で", "無効に"]],
    ["a slash before a space", ["src/ を"]],
    ["a slash at the end", ["src/"]],
    ["a slash before Japanese", ["a/あ"]],
  ])("keeps phrases without a path as they are (%s)", (_name, phrases) => {
    expect(breakAfterPathSlashes(phrases)).toEqual(phrases);
  });
});
