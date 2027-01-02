import { describe, expect, test } from "bun:test";

import { HOME_PLACEHOLDER, type LocalNames } from "@/server/domain/local-names";
import { preparePostPath, stripHidden } from "@/server/domain/post-text";

// 見えない文字と、行の区切り。ソースの上で見えなくならないよう、コードポイントで書く。
const ZERO_WIDTH = String.fromCodePoint(0x20_0b);
const BIDI_OVERRIDE = String.fromCodePoint(0x20_2e);
const BYTE_ORDER_MARK = String.fromCodePoint(0xfe_ff);
const TAG_CHARACTER = String.fromCodePoint(0xe_00_41);
const FILLER = String.fromCodePoint(0x31_64);
const SOFT_HYPHEN = String.fromCodePoint(0xad);
const ZERO_WIDTH_JOINER = String.fromCodePoint(0x20_0d);
const ZERO_WIDTH_NON_JOINER = String.fromCodePoint(0x20_0c);
const EMOJI_STYLE = String.fromCodePoint(0xfe_0f);
const LINE_SEPARATOR = String.fromCodePoint(0x20_28);
const NEXT_LINE = String.fromCodePoint(0x85);

const names: LocalNames = {
  folders: [{ path: "/Users/alice", placeholder: HOME_PLACEHOLDER }],
  people: [],
  userName: "alice",
};

describe("stripHidden", () => {
  test("turns every kind of line break into a line feed", () => {
    expect(stripHidden(`a\r\nb\rc${LINE_SEPARATOR}d${NEXT_LINE}e`)).toBe(
      "a\nb\nc\nd\ne",
    );
  });

  test("keeps a tab and a line feed", () => {
    expect(stripHidden("a\tb\nc")).toBe("a\tb\nc");
  });

  test.each([
    ["a zero-width space", ZERO_WIDTH],
    ["a bidi control", BIDI_OVERRIDE],
    ["a byte order mark", BYTE_ORDER_MARK],
    ["a tag character", TAG_CHARACTER],
    ["a filler", FILLER],
    ["a soft hyphen", SOFT_HYPHEN],
    ["a control character", String.fromCodePoint(0x01)],
    ["a private use character", String.fromCodePoint(0xe0_00)],
    ["a lone surrogate", String.fromCharCode(0xd8_00)],
  ])("removes %s", (_name, hidden) => {
    expect(stripHidden(`ab${hidden}cd`)).toBe("abcd");
  });

  test("keeps a family emoji together", () => {
    const family = `👨${ZERO_WIDTH_JOINER}👩${ZERO_WIDTH_JOINER}👧`;
    expect(stripHidden(family)).toBe(family);
  });

  test("keeps a non-joiner and an emoji style selector", () => {
    const sample = `می${ZERO_WIDTH_NON_JOINER}خواهم ❤${EMOJI_STYLE}`;
    expect(stripHidden(sample)).toBe(sample);
  });
});

describe("preparePostPath", () => {
  test("does not wrap a mention, so that a path can be written in a code span", () => {
    expect(preparePostPath("node_modules/@types/node/index.d.ts", names)).toBe(
      "node_modules/@types/node/index.d.ts",
    );
  });

  test("replaces the home folder", () => {
    expect(preparePostPath("/Users/alice/work/a.ts", names)).toBe(
      "~/work/a.ts",
    );
  });

  test("removes an invisible character", () => {
    expect(preparePostPath(`a${ZERO_WIDTH}b`, names)).toBe("ab");
  });

  test("keeps a comment as it is", () => {
    expect(preparePostPath("a<!-- c -->d", names)).toBe("a<!-- c -->d");
  });

  test("trims the path", () => {
    expect(preparePostPath("  a.ts \n", names)).toBe("a.ts");
  });
});
