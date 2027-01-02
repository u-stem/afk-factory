import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import { array, constantFrom } from "fast-check";

import {
  flatText,
  proseText,
  unescapeProse,
} from "@/server/domain/markdown-prose";
import { VERIFIED_CASES } from "@/server/domain/markdown-prose.cases.test-support";
import {
  parseMarkdown,
  walkSpans,
} from "@/server/infrastructure/markdown/markdown-tree";

// 表(`markdown-prose.cases.test-support.ts`)の文は、整えた後の文を GitHub の描画で確かめてある。ここでは、整えた後の文が変わっていないことを確かめる。
describe("proseText on the sentences checked against GitHub's renderer", () => {
  test.each(VERIFIED_CASES.map(([input, expected]) => [input, expected]))(
    "turns %j into %j",
    (input, expected) => {
      expect(proseText(input ?? "")).toBe(expected);
    },
  );
});

describe("proseText against the Markdown tree", () => {
  test.each(VERIFIED_CASES.map(([input]) => [input]))(
    "makes only text and code of %j",
    (input) => {
      expect(otherNodes(`- ${proseText(input)}`)).toEqual([]);
    },
  );

  test("makes only text and code of any run of symbols", async () => {
    await expectForAll(
      array(constantFrom(...Array.from("()\"'[]<>!`*_\\$:/.@# ax1あ")), {
        maxLength: 16,
      }),
      (characters) =>
        otherNodes(`- ${proseText(characters.join(""))}`).length === 0,
    );
  });
});

// 箇条書きの1項目に、文とコードのほかに、できた節の種類。
function otherNodes(markdown: string): readonly string[] {
  const allowed = new Set(["root", "list", "listItem", "paragraph"]);
  const others: string[] = [];
  walkSpans(parseMarkdown(markdown), (node) => {
    if (node.type === "text" || node.type === "inlineCode") return false;
    if (!allowed.has(node.type)) others.push(node.type);
    return true;
  });
  return others;
}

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

describe("proseText on brackets and quotes", () => {
  test.each([
    [
      "a call",
      "c.json(undefined) が例外になり",
      "`c.json(undefined)` が例外になり",
    ],
    ["a call with no argument", "f().", "`f()`\\."],
    ["a call in parentheses", "(a.b())", "\\(`a.b()`\\)"],
    [
      "parentheses that hold several words after a name",
      "path-scurry(3.0.0 から 4.1.6) を",
      "`path-scurry`\\(`3.0.0` から `4.1.6`\\) を",
    ],
    [
      "parentheses that hold Japanese after a number",
      "500 から 400(天気の更新は 200)に変わった",
      "500 から 400\\(天気の更新は 200\\)に変わった",
    ],
    ["a closing parenthesis in a word", "a 1.2)/x", "a `1.2`\\)`/x`"],
    ["parentheses at both ends that are not a pair", "(a)/(b)", "`(a)/(b)`"],
    ["a code span of the agent in a call", "a.b(`x`)", "`a.b`\\(`x`\\)"],
    ["a quoted value", 'a="b"', '`a="b"`'],
    ["a quoted value of several words", "a='b c'", "`a=`\\'b c\\'"],
    ["two quoted values", 'a="b",c="d"', '`a="b",c="d"`'],
    ["a quoted value before a symbol", "a='b'/c", "`a='b'/c`"],
    [
      "a quote right after a letter, read as an apostrophe",
      "f'name'",
      "`f'name`\\'",
    ],
    [
      "quotes that hold an open parenthesis",
      '"path(3.0" から 4.1)',
      '\\"`path(3.0`\\" から `4.1`\\)',
    ],
    ["a quoted key", '"a":true', '`"a":true`'],
    ["an apostrophe in quotes", "'don't'", "\\'`don't`\\'"],
    ["an unpaired opening quote in parentheses", '("a)', '\\(\\"a\\)'],
    ["an unpaired quote in parentheses", '(a")', '\\(a\\"\\)'],
    ["a quote that crosses a parenthesis", '"a(b")', '\\"`a(b`\\"\\)'],
    ["an empty value after a quoted key", '"name":""', '`"name":""`'],
    ["empty quotes after parentheses", '(a)""', '`(a)""`'],
    ["empty quotes at the end of a list", '("a","")', '\\(`"a",""`\\)'],
  ])("handles %s", (_case, text, expected) => {
    expect(proseText(text)).toBe(expected);
  });

  test("never cuts a pair of parentheses at the edge of a code span, and keeps every character", async () => {
    await expectForAll(
      array(constantFrom("(", ")", "a", ".", ",", "/", " ", "あ"), {
        maxLength: 14,
      }),
      (characters) => {
        const text = characters.join("").replaceAll(/ +/g, " ").trim();
        const prose = proseText(text);
        const spans = Array.from(prose.matchAll(/`([^`]*)`/g), ([, span]) =>
          String(span),
        );
        return (
          spans.every(closesParentheses) &&
          unescapeProse(prose).replaceAll("`", "") === text
        );
      },
    );
  });
});

describe("proseText on nested pairs", () => {
  test("never cuts a pair of parentheses or quotes that is closed in one run", async () => {
    await expectForAll(
      array(constantFrom("(", ")", '"', "a", ",", ":"), { maxLength: 10 }),
      (characters) => {
        const prose = proseText(nested(characters));
        return Array.from(prose.matchAll(/`([^`]*)`/g), ([, span]) =>
          Array.from(String(span)),
        ).every((span) => nested(span) === span.join(""));
      },
    );
  });
});

// 文字の並びから、丸括弧と引用符が、交わらずにすべて閉じた文を作る。既にそうなっている並びは、変えない。
function nested(characters: readonly string[]): string {
  const opened: string[] = [];
  let text = "";
  for (const character of characters) {
    const closes = character === ")" ? "(" : character;
    if (/[^()"]/.test(character)) {
      text += character;
    } else if (character !== "(" && opened.at(-1) === closes) {
      opened.pop();
      text += character;
    } else if (character !== ")" && !(closes === '"' && opened.includes('"'))) {
      opened.push(character);
      text += character;
    }
  }
  const closers = opened.reverse().map((mark) => (mark === "(" ? ")" : mark));
  return text + closers.join("");
}

describe("flatText", () => {
  test("keeps the marks, and drops the line breaks and the invisible characters", () => {
    expect(flatText(' key="a\u200bb\n c" ')).toBe('key="ab c"');
  });
});

// 丸括弧が、文の中で、すべて対になっているか。
function closesParentheses(text: string): boolean {
  let depth = 0;
  for (const character of text) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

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
    ["opening parentheses", "(a"],
    ["closing parentheses", "a)"],
    ["quotes that cross parentheses", "\"(a')"],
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
