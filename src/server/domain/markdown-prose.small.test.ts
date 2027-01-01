import { describe, expect, test } from "bun:test";

import { proseText, unescapeProse } from "@/server/domain/markdown-prose";
import { VERIFIED_CASES } from "@/server/domain/markdown-prose.cases.test-support";

// 表(`markdown-prose.cases.test-support.ts`)の文は、整えた後の文を GitHub の描画で確かめてある。ここでは、整えた後の文が変わっていないことを確かめる。
describe("proseText on the sentences checked against GitHub's renderer", () => {
  test.each(VERIFIED_CASES.map(([input, expected]) => [input, expected]))(
    "turns %j into %j",
    (input, expected) => {
      expect(proseText(input ?? "")).toBe(expected);
    },
  );
});

describe("proseText on ordinary prose", () => {
  test.each([
    [
      "a Japanese sentence",
      "検証は、リポジトリが持つ道具だけで流せるものにしました。",
      "検証は、リポジトリが持つ道具だけで流せるものにしました。",
    ],
    [
      "English words and full-width parentheses",
      "bun run build（約2分）も入れるか。",
      "bun run build（約2分）も入れるか。",
    ],
    [
      "a file name and a dotted name",
      "package.json の scripts.test を使いました。",
      "`package.json` の `scripts.test` を使いました。",
    ],
    [
      "a path",
      "docs/development/testing.md を参照",
      "`docs/development/testing.md` を参照",
    ],
    [
      "words in ASCII parentheses",
      "e2e は secrets が要るので入れていません (CI だけ)。",
      "e2e は secrets が要るので入れていません \\(CI だけ\\)。",
    ],
    ["a trailing period", "Run tests.", "Run tests\\."],
    ["a mention", "cc @octocat.", "cc `@octocat`\\."],
    ["a URL in parentheses", "(https://e.com).", "\\(`https://e.com`\\)\\."],
    ["a colon after a word", "Note: here", "Note\\: here"],
    ["a decimal number", "1.5 倍の時間", "`1.5` 倍の時間"],
    [
      "an agent code span",
      "`bun test` を足しました",
      "`bun test` を足しました",
    ],
  ])("handles %s", (_case, text, expected) => {
    expect(proseText(text)).toBe(expected);
  });
});

describe("proseText on code spans of the agent", () => {
  test.each([
    ["a span with a tag inside", "`<b>`x`</b>`", "`<b>`x`</b>`"],
    ["a double backtick span", "``a`` ``b``", "`a` `b`"],
    ["a span with a backtick inside", "`a``b`", "```a``b```"],
    ["padded spaces", "` a `", "`a`"],
    ["a span followed by a lone backtick", "`a`b`", "`a` `` b` ``"],
    ["a span right after a code word", "@octocat`x`", "`@octocat` `x`"],
    ["runs of backticks without a pair", "`a``b```c", "```` `a``b```c ````"],
  ])("keeps %s", (_case, text, expected) => {
    expect(proseText(text)).toBe(expected);
  });
});

describe("proseText on invisible characters and line breaks", () => {
  test.each([
    ["a zero width space", "@\u200boctocat", "`@octocat`"],
    ["a bidi override", "\u202e@octocat", "`@octocat`"],
    ["a byte order mark", "\ufeff#1", "`#1`"],
    ["a NUL", "a\u0000b", "ab"],
    ["line feeds", "a\nb\n\nc", "a b c"],
    ["carriage returns", "a\r\nb", "a b"],
    ["a line separator", "a\u2028b", "a b"],
    ["a no-break space", "a\u00a0b", "a b"],
    ["a blank text", " \n ", ""],
  ])("handles %s", (_case, text, expected) => {
    expect(proseText(text)).toBe(expected);
  });
});

describe("proseText on characters that show nothing", () => {
  // [名前, 文字]。範囲は、両端を確かめる。
  const INVISIBLE_CHARACTERS: readonly (readonly [string, string])[] = [
    ["the first variation selector", "\uFE00"],
    ["the last variation selector", "\uFE0F"],
    ["the first variation selector of the supplement", "\u{E0100}"],
    ["the last variation selector of the supplement", "\u{E01EF}"],
    ["the combining grapheme joiner", "\u034F"],
    ["the Hangul choseong filler", "\u115F"],
    ["the Hangul jungseong filler", "\u1160"],
    ["the Hangul filler", "\u3164"],
    ["the halfwidth Hangul filler", "\uFFA0"],
    ["the braille pattern blank", "\u2800"],
  ];

  test.each(INVISIBLE_CHARACTERS)("removes %s", (_name, character) => {
    expect(proseText(`@${character}octocat`)).toBe("`@octocat`");
  });

  test.each(INVISIBLE_CHARACTERS)(
    "leaves nothing of a line made only of %s",
    (_name, character) => {
      expect(proseText(character.repeat(3))).toBe("");
    },
  );

  test.each([
    ["the character after the variation selectors", "\uFE10"],
    ["the Hangul letter after the filler", "\u3165"],
    ["a braille pattern with a dot", "\u2801"],
    ["the character before the variation selector supplement", "\u{E00FF}"],
    ["the character after the variation selector supplement", "\u{E01F0}"],
  ])("keeps %s", (_name, character) => {
    expect(proseText(`a${character}b`)).toBe(`a${character}b`);
  });
});

describe("proseText on a long input", () => {
  const LENGTH = 200_000;

  // 二乗の時間になる書き方があると、数秒から数十秒かかる。線形なら、数十ミリ秒で終わる。
  // 上限は、その間の 1 秒にする。ファイルを並べて流すと CPU を取り合い、線形でも 100 ミリ秒を超えることがあるため。
  test.each([
    ["a", "a"],
    ["ab", "ab"],
    ["1.", "1."],
    ["a_", "a_"],
    ["@", "@"],
    ["#", "#"],
    ["$", "$"],
    ["a backtick", "`"],
    ["spaced backticks", "` "],
    ["backtick runs of growing lengths", "`a``b```c````d"],
    ["a mention and a space", "@a "],
    ["parentheses", "(a)"],
    ["Japanese", "あ"],
  ])("finishes quickly for %s repeated", (_case, unit) => {
    const text = unit.repeat(Math.ceil(LENGTH / unit.length));
    const start = Date.now();

    proseText(text);

    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe("unescapeProse", () => {
  test.each([
    ["punctuation", "It is big, so later (maybe)."],
    ["a mark in Japanese text", "設定(auto)を変える, 後で!"],
    ["a code span of the agent", "`a\\.b` を変える."],
    ["an unmatched backtick", "a ` b."],
    ["a code span with a backtick in it", "``a`b\\!`` を変える!"],
  ])("restores the text that proseText escaped (%s)", (_case, text) => {
    expect(unescapeProse(proseText(text))).toBe(text);
  });
});
