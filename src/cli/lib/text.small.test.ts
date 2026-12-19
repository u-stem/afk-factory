import { describe, expect, test } from "bun:test";

import {
  displayWidth,
  escapeJson,
  expandTabs,
  padEnd,
  padStart,
  stripControl,
  toOneLine,
  truncate,
  wrapText,
} from "@/cli/lib/text";

describe("displayWidth", () => {
  test.each([
    ["ascii", "abc", 3],
    ["full-width", "機能", 4],
    ["mixed", "機能ab", 6],
    ["empty", "", 0],
  ])("counts the columns of the text (%s)", (_case, text, width) => {
    expect(displayWidth(text)).toBe(width);
  });
});

describe("padEnd", () => {
  test("pads by the display width, not by the length", () => {
    expect(padEnd("機能", 6)).toBe("機能  ");
  });

  test("keeps a text that is already wide enough", () => {
    expect(padEnd("abcdef", 3)).toBe("abcdef");
  });
});

describe("padStart", () => {
  test("pads on the left by the display width", () => {
    expect(padStart("12", 4)).toBe("  12");
  });

  test("keeps a text that is already wide enough", () => {
    expect(padStart("abcdef", 3)).toBe("abcdef");
  });
});

describe("truncate", () => {
  test("keeps a text that fits", () => {
    expect(truncate("機能を足す", 10)).toBe("機能を足す");
  });

  test("cuts a long text and ends with an ellipsis within the width", () => {
    expect(truncate("機能を足して整える", 9)).toBe("機能を足…");
  });

  test("leaves a column free when a full-width character does not fit", () => {
    expect(truncate("機能を足す", 4)).toBe("機…");
  });

  test("does not cut inside a grapheme", () => {
    expect(truncate("ab👨\u{200d}👩\u{200d}👧cd", 4)).toBe("ab…");
  });

  test("returns an empty text when there is no room", () => {
    expect(truncate("abc", 0)).toBe("");
  });
});

describe("stripControl", () => {
  test.each([
    ["escape sequence", "\u001b[31mred\u001b[0m", "[31mred[0m"],
    ["carriage return", "a\rb", "ab"],
    ["bell", "a\u0007b", "ab"],
    ["delete", "a\u007fb", "ab"],
    ["c1 control", "a\u009bb", "ab"],
    ["next line", "a\u0085b", "ab"],
    ["bidi override", "a\u{202e}b", "ab"],
    ["bidi isolate", "a\u{2066}b", "ab"],
    ["arabic letter mark", "a\u{61c}b", "ab"],
    ["zero width space", "a\u{200b}b", "ab"],
    ["left-to-right mark", "a\u{200e}b", "ab"],
    ["word joiner", "a\u{2060}b", "ab"],
    ["byte order mark", "a\u{feff}b", "ab"],
    ["soft hyphen", "a\u{ad}b", "ab"],
    ["tag character", `a${String.fromCodePoint(0xe0041)}b`, "ab"],
    ["line separator", "a\u{2028}b", "ab"],
    ["paragraph separator", "a\u{2029}b", "ab"],
    ["hangul filler", "a\u{3164}b", "ab"],
    ["mongolian vowel separator", "a\u{180e}b", "ab"],
  ])("removes an unsafe character (%s)", (_case, text, safe) => {
    expect(stripControl(text)).toBe(safe);
  });

  test.each([
    ["newline and tab", "説明\n\t続き"],
    ["zero width joiner of an emoji family", "👨\u{200d}👩\u{200d}👧"],
    ["zero width non-joiner", "a\u{200c}b"],
    ["variation selector of an emoji", "❤️"],
  ])("keeps what is needed to write text (%s)", (_case, text) => {
    expect(stripControl(text)).toBe(text);
  });
});

describe("escapeJson", () => {
  test.each([
    ["delete", "\u007f", "\\u007f"],
    ["c1 control", "\u009b", "\\u009b"],
    ["line separator", "\u{2028}", "\\u2028"],
    ["bidi override", "\u{202e}", "\\u202e"],
    ["zero width joiner", "\u{200d}", "\\u200d"],
    ["tag character", String.fromCodePoint(0xe0041), "\\udb40\\udc41"],
    ["hangul filler", "\u{3164}", "\\u3164"],
  ])("escapes an unsafe character in a string (%s)", (_case, char, escaped) => {
    expect(escapeJson(JSON.stringify(`a${char}b`))).toBe(`"a${escaped}b"`);
  });

  test("keeps the newlines of the layout", () => {
    expect(escapeJson(JSON.stringify({ a: 1 }, null, 2))).toBe(
      '{\n  "a": 1\n}',
    );
  });

  test("gives back the same value when parsed", () => {
    const value = {
      title: "a\u{202e}b\u007f\u{2028}\u{200d}",
      tag: String.fromCodePoint(0xe0041),
      "key\u009b": ["\u{3164}"],
    };

    expect(JSON.parse(escapeJson(JSON.stringify(value)))).toEqual(value);
  });

  test("leaves no unsafe character in the text", () => {
    const text = escapeJson(
      JSON.stringify(
        { title: "a\u{202e}b\u007f\u{2028}\u{200d}\u009b\u{3164}" },
        null,
        2,
      ),
    );

    expect(text.replaceAll("\n", "")).not.toMatch(
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{3164}\u{180e}]/u,
    );
  });
});

describe("wrapText", () => {
  test("keeps a text that fits", () => {
    expect(wrapText("機能を足す", 10)).toEqual(["機能を足す"]);
  });

  test("breaks a long text into lines that fit the width", () => {
    expect(wrapText("機能を足して整える", 6)).toEqual([
      "機能を",
      "足して",
      "整える",
    ]);
  });

  test("does not break inside a grapheme", () => {
    expect(wrapText("ab👨\u{200d}👩\u{200d}👧cd", 2)).toEqual([
      "ab",
      "👨\u{200d}👩\u{200d}👧",
      "cd",
    ]);
  });

  test("puts a character wider than the width on a line of its own", () => {
    expect(wrapText("機能", 1)).toEqual(["機", "能"]);
  });

  test("does not break when there is no width to fit", () => {
    expect(wrapText("abc", 0)).toEqual(["abc"]);
  });

  test("keeps an empty text as one empty line", () => {
    expect(wrapText("", 4)).toEqual([""]);
  });
});

describe("wrapText that keeps punctuation off the start of a line", () => {
  test("leaves the full stop at the end of the line before", () => {
    expect(wrapText("あいう。えお", 6, { hangPunctuation: true })).toEqual([
      "あいう。",
      "えお",
    ]);
  });

  test("leaves a closing bracket at the end of the line before", () => {
    expect(wrapText("あいう）えお", 6, { hangPunctuation: true })).toEqual([
      "あいう）",
      "えお",
    ]);
  });

  test("breaks as usual without the option", () => {
    expect(wrapText("あいう。えお", 6)).toEqual(["あいう", "。えお"]);
  });

  test("breaks before a character that may start a line", () => {
    expect(wrapText("あいうえお", 6, { hangPunctuation: true })).toEqual([
      "あいう",
      "えお",
    ]);
  });
});

describe("wrapText with ambiguous-width characters counted as wide", () => {
  test("counts a Greek letter as two columns", () => {
    expect(wrapText("αβγδ", 4, { ambiguousWide: true })).toEqual(["αβ", "γδ"]);
  });

  test("counts a Greek letter as one column by default", () => {
    expect(wrapText("αβγδ", 4)).toEqual(["αβγδ"]);
  });

  test("counts a box-drawing line as two columns each", () => {
    expect(wrapText("─".repeat(6), 6, { ambiguousWide: true })).toEqual([
      "───",
      "───",
    ]);
  });
});

describe("expandTabs", () => {
  test.each([
    ["a tab at the start", "\tx", 0, "        x"],
    ["a tab after text", "ab\tx", 0, "ab      x"],
    ["two tabs", "a\t\tb", 0, "a               b"],
    ["a tab from a column that is not a stop", "ab\tx", 4, "ab  x"],
    ["no tab", "abc", 0, "abc"],
    ["a wide character before the tab", "機\tx", 0, "機      x"],
  ])("expands %s", (_case, text, startColumn, expected) => {
    expect(expandTabs(text, startColumn)).toBe(expected);
  });

  test("keeps the ambiguous-width characters in the count when asked to", () => {
    expect(expandTabs("α\tx", 0, { ambiguousWide: true })).toBe("α      x");
  });

  test("starts from the first column when no column is given", () => {
    expect(expandTabs("ab\tx")).toBe("ab      x");
  });

  test("leaves no tab in the result", () => {
    expect(expandTabs("\t\t\ta\t", 0)).not.toContain("\t");
  });
});

describe("toOneLine", () => {
  test("joins lines and trims the ends", () => {
    expect(toOneLine("  one\n two\t three \n")).toBe("one two three");
  });

  test("removes control characters", () => {
    expect(toOneLine("a\u001b[2Jb")).toBe("a[2Jb");
  });
});
