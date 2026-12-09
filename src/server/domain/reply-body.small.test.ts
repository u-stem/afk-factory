import { describe, expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { INVISIBLE } from "@/server/domain/markdown-prose";
import {
  BODY_QUOTE_LEAD,
  RENDERED_BODY_MAX_LENGTH,
  renderReplyBody,
  TRUNCATION_NOTE,
} from "@/server/domain/reply-body";

const REPOSITORY = "o/r";

// 幅のない文字と、向きの制御の文字。
const ZERO_WIDTH = String.fromCodePoint(0x200b);
const BIDI_OVERRIDE = String.fromCodePoint(0x202e);
const WORD_JOINER = String.fromCodePoint(0x2060);
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);
const TAG_LATIN_A = String.fromCodePoint(0xe0041);
const LINE_SEPARATOR = String.fromCodePoint(0x2028);
const IDEOGRAPHIC_SPACE = String.fromCodePoint(0x3000);

// 返した本文の全体。1つの引用になっている。
function rendered(body: string): string {
  const result = renderReplyBody(body, REPOSITORY);
  if (result.kind !== "text") throw new Error(`held: ${result.reason}`);
  return result.text;
}

// 引用の印を外した、本文の中身。印のない行があれば、落とす。
function unquoted(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      if (!line.startsWith(BODY_QUOTE_LEAD)) {
        throw new Error(
          `A line without the quote lead: ${JSON.stringify(line)}`,
        );
      }
      return line.slice(BODY_QUOTE_LEAD.length);
    })
    .join("\n");
}

// 引用の印を外した、本文の中身。
function inner(body: string): string {
  const text = rendered(body);
  return text === "" ? "" : unquoted(text);
}

// GitHub と同じ GFM の規則(CommonMark と、表、取り消し線、自動リンク、タスク)で描いた HTML。
// 通知と参照は、GitHub が描いた後の文字から見つけるので、ここでは確かめない(`markdown-prose.cases.ts` の確かめに頼る)。
function html(text: string): string {
  return renderToStaticMarkup(
    createElement(Markdown, { remarkPlugins: [remarkGfm] }, text),
  );
}

function tagNames(text: string): string[] {
  return Array.from(html(text).matchAll(/<\/?([a-z0-9]+)/g), (m) => m[1] ?? "");
}

// HTML から、タグを外し、実体参照を戻した、見える文字。
function textOf(markup: string): string {
  return markup
    .replaceAll(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
}

// 描いた後の、見える文字。
function visible(text: string): string {
  return textOf(html(text));
}

// コードの範囲の外の、見える文字。描くのは1回だけで、できた HTML から、コードの範囲を除く。
function visibleOutsideCode(text: string): string {
  return textOf(html(text).replaceAll(/<code>.*?<\/code>/gs, ""));
}

// GitHub が、描いた後の文字から、通知か参照にする並び。
// 通知は、`@` に ASCII の英数字が続くもの(利用者名は、英数字とハイフンだけ)。参照は、`#` に数字、`GH-` に数字、`owner/repo#` に数字が続くもの。
// `@_` と `#_` は、`_` が語の文字でも、通知にも参照にもならない。
const ACTIVE_REFERENCE = /@[A-Za-z0-9]|#\d|GH-\d|[\w.-]+\/[\w.-]+#\d/i;

// [入力, 見える文字に含まれるはずの文字列]。入力は、GitHub が何かに変えうる並び。
const ATTACKS: readonly (readonly [string, string])[] = [
  ["@org/team please look", "@org/team please look"],
  ["@user", "@user"],
  ["thanks @user!", "thanks @user!"],
  ["#1", "#1"],
  ["fixes #123", "fixes #123"],
  ["GH-1", "GH-1"],
  ["owner/repo#1", "owner/repo#1"],
  ["/deploy", "/deploy"],
  ["   /deploy", "/deploy"],
  [`${IDEOGRAPHIC_SPACE}/deploy`, "/deploy"],
  ["ok\n  /deploy now\nnext", "/deploy now"],
  ["/", "/"],
  ["```suggestion\nfoo\n```", "```suggestion"],
  ["    ```suggestion\nfoo\n```", "```suggestion"],
  ["~~~\nfoo\n~~~", "~~~"],
  ["~~~suggestion\nfoo", "~~~suggestion"],
  ['<img src="y.png" onerror="x">', '<img src="y.png" onerror="x">'],
  ["<!-- hidden -->", "<!-- hidden -->"],
  ["<details><summary>s</summary>x</details>", "<details><summary>s</summary>"],
  ["<script>alert(1)</script>", "<script>alert(1)</script>"],
  ["![alt](pic.png)", "![alt](pic.png)"],
  ["[text](page.md)", "[text](page.md)"],
  ["[text][ref]\n\n[ref]: page.md", "[ref]"],
  ["[ref]: page.md", "[ref]"],
  ["Title\n=====", "====="],
  ["Title\n-----", "-----"],
  ["# h1\n## h2", "# h1"],
  ["> quote\n> more", "> quote"],
  ["- a\n- b", "- a"],
  ["* a\n+ b", "* a"],
  ["1. one\n2) two", "1. one"],
  ["| a | b |\n|---|---|\n| 1 | 2 |", "| a | b |"],
  ["- [ ] todo\n- [x] done", "[x]"],
  ["***\n---\n___", "***"],
  ["&#64;user &commat;user", "&#64;user"],
  ["a\\\nb", "a\\"],
  ["`code` and ``more`` and `", "code"],
  ["\\`@user\\`", "\\"],
  ["$x$ and $$y$$", "$x$"],
  [":+1: :smile:", ":+1:"],
  ["a@example.com", "a@example.com"],
  [`a${ZERO_WIDTH}@${WORD_JOINER}user`, "a@user"],
  [`${BIDI_OVERRIDE}@user${BYTE_ORDER_MARK}${TAG_LATIN_A}`, "@user"],
  ["a\r\n/deploy\r\nb", "/deploy"],
  [`x${LINE_SEPARATOR}/deploy`, "/deploy"],
  ["`a`/deploy", "/deploy"],
];

describe("renderReplyBody on text that GitHub could turn into markup", () => {
  test.each(ATTACKS)(
    "makes %j only a quote of paragraphs and code spans",
    (input) => {
      expect(
        tagNames(rendered(input)).filter(
          (tag) => tag !== "blockquote" && tag !== "p" && tag !== "code",
        ),
      ).toEqual([]);
    },
  );

  test.each(ATTACKS)("makes %j a single quote", (input) => {
    expect(html(rendered(input)).match(/<blockquote>/g)).toHaveLength(1);
  });

  test.each(ATTACKS)("makes the whole of %j one quote", (input) => {
    const markup = html(rendered(input));
    expect([
      markup.startsWith("<blockquote>"),
      markup.endsWith("</blockquote>"),
    ]).toEqual([true, true]);
  });

  test.each(ATTACKS)("keeps the words of %j readable", (input, expected) => {
    expect(visible(rendered(input))).toContain(expected);
  });

  test.each(ATTACKS)(
    "leaves no mention or reference of %j in plain text",
    (input) => {
      expect(visibleOutsideCode(rendered(input))).not.toMatch(ACTIVE_REFERENCE);
    },
  );

  test.each(ATTACKS)(
    "starts no line of %j with a markup character",
    (input) => {
      const lines = inner(input).split("\n");
      expect(
        lines.filter((line) =>
          /^([/>#*+|=~$-]|\d+[.)]|`{3,}[^`]*$)/.test(line),
        ),
      ).toEqual([]);
    },
  );

  test.each(ATTACKS)("starts every line of %j with the quote lead", (input) => {
    expect(
      rendered(input)
        .split("\n")
        .filter((line) => !line.startsWith(BODY_QUOTE_LEAD)),
    ).toEqual([]);
  });
});

describe("renderReplyBody's quote", () => {
  test("starts every line with the lead, a blank line too", () => {
    expect(rendered("一つ目。\n\n二つ目。")).toBe("> 一つ目。\n> \n> 二つ目。");
  });

  test("starts the note of a cut text with the lead", () => {
    expect(
      rendered("あ".repeat(RENDERED_BODY_MAX_LENGTH + 50))
        .split("\n")
        .at(-1),
    ).toBe(`> ${TRUNCATION_NOTE}`);
  });

  test("leaves a text with nothing in it as an empty text", () => {
    expect(rendered(" \n ")).toBe("");
  });

  test.each([
    "bors merge",
    "bors r+",
    "ok to test",
    "test this please",
    "/deploy",
    "@dependabot merge",
    "@dependabot rebase",
    "/retest",
    "!merge",
    "retest this please",
    "LGTM",
  ])("puts %j after the lead, so that no line starts with it", (command) => {
    expect(
      rendered(`${command}\nnext line\n\n${command}`)
        .split("\n")
        .filter((line) => !line.startsWith("> ")),
    ).toEqual([]);
  });

  test("keeps a command that the agent wrote as words in the quote", () => {
    expect(inner("bors merge\nok to test")).toBe("bors merge\nok to test");
  });
});

describe("renderReplyBody on text that must reach the reader", () => {
  test.each([
    ["Japanese", "検証を直しました。ボタンの色は青です。"],
    [
      "Japanese with full-width marks",
      "（確認済み）：「はい」、問題ありません。",
    ],
    ["emoji", "直しました 🎉"],
    ["plain English", "Fixed the check and updated the test"],
  ])("passes %s through unchanged", (_name, input) => {
    expect(inner(input)).toBe(input);
  });

  test("keeps the paragraphs of a long reply", () => {
    expect(inner("一つ目。\n\n二つ目。\n三つ目。")).toBe(
      "一つ目。\n\n二つ目。\n三つ目。",
    );
  });

  test("collapses runs of blank lines to one", () => {
    expect(inner("a\n\n\n\nb")).toBe("a\n\nb");
  });

  test("drops blank lines at both ends", () => {
    expect(inner("\n\n a \n\n")).toBe("a");
  });

  test("turns CRLF, CR and the line separator into line breaks", () => {
    expect(inner(`a\r\nb\rc${LINE_SEPARATOR}d`)).toBe("a\nb\nc\nd");
  });

  test("removes zero-width, bidi, tag and byte order mark characters", () => {
    expect(
      inner(
        `a${ZERO_WIDTH}b${BIDI_OVERRIDE}c${WORD_JOINER}d${BYTE_ORDER_MARK}e${TAG_LATIN_A}f`,
      ),
    ).toBe("abcdef");
  });

  test.each([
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
  ])("removes %s", (_name, character) => {
    expect(inner(`a${character}b`)).toBe("ab");
  });

  test.each([
    ["the first variation selector", "\uFE00"],
    ["the Hangul filler", "\u3164"],
    ["the braille pattern blank", "\u2800"],
  ])("leaves no text of a body made only of %s", (_name, character) => {
    expect(rendered(character.repeat(5))).toBe("");
  });

  test("keeps a braille pattern that has a dot", () => {
    expect(inner("a\u2801b")).toBe("a\u2801b");
  });

  test("removes control characters", () => {
    expect(
      inner(`a${String.fromCodePoint(0)}b${String.fromCodePoint(7)}c`),
    ).toBe("abc");
  });

  test("turns a tab into a space", () => {
    expect(inner("a\tb")).toBe("a b");
  });
});

describe("renderReplyBody on a long text", () => {
  test("cuts the text and ends with the factory's note", () => {
    const text = inner("あ".repeat(RENDERED_BODY_MAX_LENGTH + 50));
    expect(text).toBe(
      `${"あ".repeat(RENDERED_BODY_MAX_LENGTH)}\n\n${TRUNCATION_NOTE}`,
    );
  });

  test("keeps a text of exactly the limit", () => {
    expect(inner("あ".repeat(RENDERED_BODY_MAX_LENGTH))).toBe(
      "あ".repeat(RENDERED_BODY_MAX_LENGTH),
    );
  });

  test("cuts at a space near the limit, not in the middle of a word", () => {
    const text = inner(
      `${"あ".repeat(RENDERED_BODY_MAX_LENGTH - 10)} word wordword`,
    );
    expect(text).toBe(
      `${"あ".repeat(RENDERED_BODY_MAX_LENGTH - 10)} word\n\n${TRUNCATION_NOTE}`,
    );
  });

  test("counts the limit in code points, not UTF-16 units", () => {
    expect(inner("🎉".repeat(RENDERED_BODY_MAX_LENGTH))).toBe(
      "🎉".repeat(RENDERED_BODY_MAX_LENGTH),
    );
  });

  test("leaves nothing but the note when only blanks come before the cut", () => {
    expect(inner(`${" ".repeat(RENDERED_BODY_MAX_LENGTH)}x`)).toBe(
      TRUNCATION_NOTE,
    );
  });
});

describe("renderReplyBody on URLs", () => {
  test.each([
    ["a URL of another host", "see https://example.com/x"],
    ["a URL of another host in angle brackets", "<https://example.com>"],
    ["a URL of another host in a link", "[a](https://example.com)"],
    ["an image from another host", "![a](https://example.com/a.png)"],
    ["a reference link target", "[a]: https://example.com"],
    ["a plain http URL", "http://github.com/o/r/pull/1"],
    ["a www address", "see www.example.com"],
    ["a URL in capitals", "HTTPS://EXAMPLE.COM"],
    ["an ftp URL", "ftp://example.com"],
    ["a file URL", "file:///etc/passwd"],
    ["a mailto address", "mailto:a@example.com"],
    ["a javascript scheme", "javascript:alert(1)"],
    ["a scheme with no host", "https://"],
    ["a URL of another repository", "https://github.com/other/r/pull/1"],
    ["a URL of a repository with a longer name", "https://github.com/o/r2"],
    ["a URL of a repository with a suffix", "https://github.com/o/r-x/pull/1"],
    ["a user info trick", "https://github.com@evil.example/o/r"],
    ["a user info trick after the name", "https://github.com/o/r@evil.example"],
    ["a path that leaves the repository", "https://github.com/o/r/../x/y"],
    ["a path with a dot segment", "https://github.com/o/r/./x"],
    ["an encoded dot segment", "https://github.com/o/r/%2e%2e/x"],
    ["a gist", "https://gist.github.com/o/abc"],
    ["a subdomain of github.com", "https://www.github.com/o/r"],
    ["a scheme glued to a word", "xhttps://github.com/o/r"],
    [
      "one foreign URL among allowed ones",
      "https://github.com/o/r/pull/1 https://e.example",
    ],
  ])("holds %s", (_name, input) => {
    expect(renderReplyBody(input, REPOSITORY)).toEqual({
      kind: "held",
      reason: "url",
    });
  });

  test.each([
    ["a pull request", "https://github.com/o/r/pull/3"],
    ["the repository", "https://github.com/o/r"],
    ["a comment anchor", "https://github.com/o/r/pull/3#issuecomment-9"],
    ["a file with a query", "https://github.com/o/r/blob/main/a.ts?plain=1#L3"],
    ["a different case of the name", "HTTPS://GitHub.com/O/R/pull/3"],
    ["a three-dot compare", "https://github.com/o/r/compare/a...b"],
  ])("lets through %s of the same repository", (_name, input) => {
    expect(renderReplyBody(input, REPOSITORY).kind).toBe("text");
  });

  test("lets through a URL at the end of a sentence", () => {
    expect(inner("詳しくは https://github.com/o/r/pull/3。")).toBe(
      "詳しくは `https://github.com/o/r/pull/3`。",
    );
  });

  test("lets through a URL in parentheses", () => {
    expect(inner("(see https://github.com/o/r/pull/3).")).toBe(
      "\\(see `https://github.com/o/r/pull/3`\\)\\.",
    );
  });

  test("lets through a URL that touches Japanese text", () => {
    expect(inner("https://github.com/o/r/pull/3を見てください")).toBe(
      "`https://github.com/o/r/pull/3`を見てください",
    );
  });

  test("never makes a link of an allowed URL", () => {
    expect(
      tagNames(rendered("see https://github.com/o/r/pull/3 now")),
    ).not.toContain("a");
  });

  test("holds every URL when the repository name is malformed", () => {
    expect(renderReplyBody("https://github.com/o/r", "o/../r").kind).toBe(
      "held",
    );
  });

  test("keeps Japanese text next to a word that is not a URL", () => {
    expect(inner("data: 追加, file: abc")).toBe("data\\: 追加\\, file\\: abc");
  });
});

describe("renderReplyBody's plain text", () => {
  test("is the text before escaping, without the URLs of the repository", () => {
    expect(
      renderReplyBody(
        "see https://github.com/o/r/pull/3 and @user\n/deploy",
        REPOSITORY,
      ),
    ).toEqual({
      kind: "text",
      text: "> see `https://github.com/o/r/pull/3` and `@user`\n> `/deploy`",
      plain: "see  and @user\n/deploy",
    });
  });
});

// 乱数の種から決まる並びで、危ない文字の組み合わせを大量に作る。
function sequence(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const PIECES = [
  "@",
  "#",
  "`",
  "```",
  "~~~",
  "<",
  ">",
  "[",
  "]",
  "(",
  ")",
  "|",
  "-",
  "---",
  "===",
  "*",
  "_",
  "~",
  "\\",
  "&",
  "!",
  "$",
  ":",
  "/",
  "1.",
  "2)",
  " ",
  "  ",
  "\n",
  "\n\n",
  "GH-1",
  "#12",
  "@user",
  "a/b#3",
  "<b>",
  "</b>",
  "<!--",
  "-->",
  "word",
  "あ",
  ZERO_WIDTH,
  BIDI_OVERRIDE,
  "\r\n",
  "\t",
];

// 記号と語を、乱数で並べた入力。
function generated(next: () => number, pieces: number): string {
  return Array.from(
    { length: pieces },
    () => PIECES.at(Math.floor(next() * PIECES.length)) ?? "",
  ).join("");
}

// 上限を超える長さまで、語と空白を足した入力。切る位置が、記号の途中にも、語の途中にも当たる。
function longGenerated(next: () => number): string {
  let text = "";
  while (Array.from(text).length < RENDERED_BODY_MAX_LENGTH + 300) {
    text += `${generated(next, 1 + Math.floor(next() * 14))} word `;
  }
  return text;
}

// 守られていない箇所を探す。
// - すべての行が、引用の印で始まる
// - 行の頭は、ASCII の英数字、ASCII 以外の文字、バッククォート、バックスラッシュのどれか
// - ASCII の記号は、コードの範囲の中か、バックスラッシュの後にしかない
// - バッククォートは、同じ長さの並びと対になって、コードの範囲を作る。対にならない並びは、バックスラッシュの後にしかない
const ASCII_SYMBOL = /[\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E]/;

function unprotected(text: string): string[] {
  const found: string[] = [];
  // 空の本文は、行を持たない。
  for (const raw of text === "" ? [] : text.split("\n")) {
    if (!raw.startsWith(BODY_QUOTE_LEAD)) {
      found.push(`without the lead: ${raw}`);
      continue;
    }
    const line = raw.slice(BODY_QUOTE_LEAD.length);
    if (line !== "" && !/^(?:[A-Za-z0-9]|\P{ASCII}|`|\\)/u.test(line)) {
      found.push(`bad start: ${line}`);
    }
    let at = 0;
    while (at < line.length) {
      const char = line.charAt(at);
      if (char === "\\") {
        if (!ASCII_SYMBOL.test(line.charAt(at + 1))) {
          found.push(`backslash before a non-symbol: ${line}`);
        }
        at += 2;
      } else if (char === "`") {
        const fence = /^`+/.exec(line.slice(at))?.[0] ?? "`";
        const closing = Array.from(
          line.slice(at + fence.length).matchAll(/`+/g),
        ).find((run) => run[0].length === fence.length);
        if (closing === undefined) {
          found.push(`a backtick with no pair: ${line}`);
          at += fence.length;
        } else {
          at += fence.length + closing.index + fence.length;
        }
      } else {
        if (ASCII_SYMBOL.test(char)) found.push(`bare ${char}: ${line}`);
        at += 1;
      }
    }
  }
  return found;
}

describe("the check for what is not protected", () => {
  test.each([
    ["a bare mention", "> @user"],
    ["a bare angle bracket", "> a < b"],
    ["a bare hash", "> fixes #1"],
    ["a line without the lead", "word"],
    ["a line that starts with a slash", "> /deploy"],
    ["a line that starts with a symbol", "> -a"],
    ["a backtick with no pair", "> a ` b"],
    ["a backtick run with a pair of another length", "> ``a`"],
    ["a backslash before a letter", "> a\\b"],
    ["a backslash at the end", "> a\\"],
  ])("finds %s", (_name, text) => {
    expect(unprotected(text)).not.toEqual([]);
  });

  test.each([
    ["words", "> word あ"],
    ["a blank line", "> "],
    ["a code span", "> `@user` and `a < b`"],
    ["a double backtick span", "> ``a`b``"],
    ["escaped symbols", "> a\\. \\@ \\\\ \\`"],
    ["a line that starts with a code span", "> `/deploy` now"],
    ["a line that starts with a backslash", "> \\(see\\)"],
  ])("lets through %s", (_name, text) => {
    expect(unprotected(text)).toEqual([]);
  });
});

describe("renderReplyBody on generated combinations", () => {
  const next = sequence(20_261_209);
  const short = Array.from({ length: 400 }, () =>
    generated(next, 1 + Math.floor(next() * 14)),
  );
  const long = Array.from({ length: 12 }, () => longGenerated(next));
  const results = [...short, ...long].map((input) => ({
    input,
    result: renderReplyBody(input, REPOSITORY),
  }));
  // 止められなかったものの、本文。
  const texts = results.flatMap(({ input, result }) =>
    result.kind === "text"
      ? [{ input, text: result.text, plain: result.plain }]
      : [],
  );

  test("generates inputs that reach the limit of the length", () => {
    expect(
      long.every(
        (input) => Array.from(input).length > RENDERED_BODY_MAX_LENGTH,
      ),
    ).toBe(true);
  });

  test("generates inputs that are not held", () => {
    expect(texts.length).toBeGreaterThan(results.length / 2);
  });

  test("protects every symbol and starts every line with the lead", () => {
    expect(
      texts.flatMap(({ input, text }) =>
        unprotected(text).map(
          (problem) => `${JSON.stringify(input)}: ${problem}`,
        ),
      ),
    ).toEqual([]);
  });

  test("makes only a quote of paragraphs and code spans", () => {
    const tags = texts.flatMap(({ text }) => tagNames(text));
    expect(
      tags.filter(
        (tag) => tag !== "blockquote" && tag !== "p" && tag !== "code",
      ),
    ).toEqual([]);
  });

  test("makes a single quote of every text that is not empty", () => {
    expect(
      texts.filter(
        ({ text }) =>
          text !== "" && html(text).match(/<blockquote>/g)?.length !== 1,
      ),
    ).toEqual([]);
  });

  test("leaves no mention or reference in the text outside the code spans", () => {
    expect(
      texts
        .filter(({ text }) => ACTIVE_REFERENCE.test(visibleOutsideCode(text)))
        .map(({ input }) => input),
    ).toEqual([]);
  });

  test("leaves no control or invisible character", () => {
    expect(
      texts
        .filter(
          ({ text }) =>
            text.replaceAll("\n", "").match(INVISIBLE) !== null ||
            /[\p{Co}\p{Cs}]/u.test(text),
        )
        .map(({ input }) => input),
    ).toEqual([]);
  });

  test("gives a text that is not empty whenever the input has something to show", () => {
    expect(
      texts
        .filter(
          ({ input, text }) =>
            input.replaceAll(INVISIBLE, "").trim() !== "" && text === "",
        )
        .map(({ input }) => input),
    ).toEqual([]);
  });

  test("gives no text for an input that has nothing to show", () => {
    expect(
      texts
        .filter(
          ({ input, text }) =>
            input.replaceAll(INVISIBLE, "").trim() === "" && text !== "",
        )
        .map(({ input }) => input),
    ).toEqual([]);
  });

  test("keeps the plain text within the limit", () => {
    expect(
      texts.filter(
        ({ plain }) => Array.from(plain).length > RENDERED_BODY_MAX_LENGTH,
      ),
    ).toEqual([]);
  });

  test("ends the text that it cut with the note, as a line of the quote", () => {
    expect(
      long.filter(
        (input) =>
          !rendered(input).endsWith(`\n${BODY_QUOTE_LEAD}${TRUNCATION_NOTE}`),
      ),
    ).toEqual([]);
  });

  test("holds a body with a URL of another host wherever the URL is", () => {
    const withUrl = short.map((input, index) => {
      const at = index % (input.length + 1);
      return `${input.slice(0, at)} https://evil.example/x ${input.slice(at)}`;
    });
    expect(
      withUrl.filter(
        (input) => renderReplyBody(input, REPOSITORY).kind !== "held",
      ),
    ).toEqual([]);
  });
});
