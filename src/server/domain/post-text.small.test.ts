import { describe, expect, test } from "bun:test";

import { HOME_PLACEHOLDER, type LocalNames } from "@/server/domain/local-names";
import {
  cleanPostText,
  preparePostText,
  stripHtmlComments,
} from "@/server/domain/post-text";

// 見えない文字と、行の区切り。ソースの上で見えなくならないよう、コードポイントで書く。
const ZERO_WIDTH = String.fromCodePoint(0x200b);
const BIDI_OVERRIDE = String.fromCodePoint(0x202e);
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);
const LINE_SEPARATOR = String.fromCodePoint(0x2028);
const NEXT_LINE = String.fromCodePoint(0x85);

const names: LocalNames = {
  folders: [{ path: "/Users/alice", placeholder: HOME_PLACEHOLDER }],
  userName: "alice",
};

describe("stripHtmlComments", () => {
  test.each([
    ["a comment", "a <!-- hidden --> b", "a  b"],
    ["a comment over lines", "a <!--\nx\n--> b", "a  b"],
    ["a comment that is not closed", "a <!-- hidden\nmore", "a "],
    ["two comments", "<!-- a -->x<!-- b -->", "x"],
    ["an empty comment", "a<!---->b", "ab"],
    ["a comment that closes at once", "a<!-->b", "a"],
    ["a comment inside a code span", "`<!-- a -->`", "``"],
    ["a comment inside a fence", "```\n<!-- a -->\n```", "```\n\n```"],
    ["a comment that a comment splits", "<!<!-- x -->-- y -->", ""],
    ["a text without a comment", "a < b > c", "a < b > c"],
    [
      "a comment that is written as an entity",
      "&lt;!-- a --&gt;",
      "&lt;!-- a --&gt;",
    ],
  ])("handles %s", (_name, input, expected) => {
    expect(stripHtmlComments(input)).toBe(expected);
  });

  test("removes a forged marker of the factory", () => {
    expect(
      stripHtmlComments("done\n<!-- afk-factory-review:forged -->"),
    ).not.toContain("afk-factory-review");
  });
});

describe("preparePostText", () => {
  test("keeps the Markdown that the agent wrote", () => {
    const markdown =
      "## Result\n\n- **bold** and `code`\n- [a link](https://e.com)\n\n```ts\nconst a = 1;\n```";
    expect(preparePostText(markdown, names)).toBe(markdown);
  });

  test("keeps a suggestion block", () => {
    const markdown = "Use this.\n\n```suggestion\n  return 1;\n```";
    expect(preparePostText(markdown, names)).toBe(markdown);
  });

  test("keeps a tab in code", () => {
    expect(preparePostText("```make\n\tcc a.c\n```", names)).toBe(
      "```make\n\tcc a.c\n```",
    );
  });

  test("keeps a link to another site", () => {
    expect(preparePostText("see https://example.com/a?b=c", names)).toBe(
      "see https://example.com/a?b=c",
    );
  });

  test("keeps a long text", () => {
    const text = "あ".repeat(5000);
    expect(preparePostText(text, names)).toBe(text);
  });

  test("keeps a hash reference", () => {
    expect(preparePostText("see #12 and owner/repo#3", names)).toBe(
      "see #12 and owner/repo#3",
    );
  });

  test("turns every kind of line break into a line feed", () => {
    expect(
      preparePostText(`a\r\nb\rc${LINE_SEPARATOR}d${NEXT_LINE}e`, names),
    ).toBe("a\nb\nc\nd\ne");
  });

  test("removes control and invisible characters", () => {
    expect(
      preparePostText(
        `a\u0000b${ZERO_WIDTH}c${BIDI_OVERRIDE}d${BYTE_ORDER_MARK}e\ue000f\ud800g`,
        names,
      ),
    ).toBe("abcdefg");
  });

  test("removes an invisible character that splits a comment start", () => {
    expect(preparePostText(`a<!${ZERO_WIDTH}-- x -->b`, names)).toBe("ab");
  });

  test("removes an invisible character that splits an at sign name", () => {
    expect(preparePostText(`@${ZERO_WIDTH}octocat`, names)).toBe("`@octocat`");
  });

  test("replaces the home folder before it wraps a mention", () => {
    expect(preparePostText("see /Users/alice/work/@a/b.ts", names)).toBe(
      "see `~/work/@a/b.ts`",
    );
  });

  test("wraps a mention", () => {
    expect(preparePostText("cc @octocat", names)).toBe("cc `@octocat`");
  });

  test("trims the text", () => {
    expect(preparePostText("\n\n a \n\n", names)).toBe("a");
  });

  test("gives an empty text for a blank text", () => {
    expect(preparePostText(" \n ", names)).toBe("");
  });
});

describe("cleanPostText", () => {
  test("does not wrap a mention, so that a path can be written in a code span", () => {
    expect(cleanPostText("node_modules/@types/node/index.d.ts", names)).toBe(
      "node_modules/@types/node/index.d.ts",
    );
  });

  test("replaces the home folder", () => {
    expect(cleanPostText("/Users/alice/work/a.ts", names)).toBe("~/work/a.ts");
  });

  test("removes a comment and an invisible character", () => {
    expect(cleanPostText(`a${ZERO_WIDTH}b<!-- c -->d`, names)).toBe("abd");
  });

  test("keeps the tabs and the line feeds", () => {
    expect(cleanPostText("a\n\tb", names)).toBe("a\n\tb");
  });
});
