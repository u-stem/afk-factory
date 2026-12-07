import { describe, expect, test } from "bun:test";

import {
  displayWidth,
  padEnd,
  padStart,
  stripControl,
  toOneLine,
  truncate,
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
    expect(truncate("ab👨‍👩‍👧cd", 4)).toBe("ab…");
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
    ["bidi override", "a‮b", "ab"],
    ["line separator", "a b", "ab"],
  ])("removes a control character (%s)", (_case, text, safe) => {
    expect(stripControl(text)).toBe(safe);
  });

  test("keeps newlines, tabs and Japanese text", () => {
    expect(stripControl("説明\n\t続き")).toBe("説明\n\t続き");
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
