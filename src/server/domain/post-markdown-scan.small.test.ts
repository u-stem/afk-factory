import { describe, expect, test } from "bun:test";

import {
  applyEdits,
  codeSpan,
  decodedText,
  MENTION_SHAPE,
  mentionWords,
  scanSource,
} from "@/server/domain/post-markdown-scan";

function chars(text: string, start: number, end: number): string[] {
  return scanSource(text, { start, end }).map((item) => item.char);
}

function words(text: string) {
  return mentionWords(scanSource(text, { start: 0, end: text.length }));
}

describe("applyEdits", () => {
  test("replaces the ranges and keeps the rest", () => {
    expect(
      applyEdits("abcdef", [
        { start: 1, end: 2, text: "X" },
        { start: 4, end: 6, text: "YY" },
      ]),
    ).toBe("aXcdYY");
  });

  test("applies the edits in the order of the text", () => {
    expect(
      applyEdits("abcdef", [
        { start: 4, end: 5, text: "Y" },
        { start: 1, end: 2, text: "X" },
      ]),
    ).toBe("aXcdYf");
  });

  test("inserts at a position", () => {
    expect(applyEdits("ab", [{ start: 1, end: 1, text: "-" }])).toBe("a-b");
  });

  test("skips an edit that starts inside the range of an earlier edit", () => {
    expect(
      applyEdits("abcdef", [
        { start: 1, end: 4, text: "X" },
        { start: 2, end: 3, text: "Y" },
      ]),
    ).toBe("aXef");
  });

  test("applies an insertion before a replacement at the same position", () => {
    expect(
      applyEdits("abc", [
        { start: 1, end: 2, text: "X" },
        { start: 1, end: 1, text: "-" },
      ]),
    ).toBe("a-Xc");
  });

  test("gives the text back when there is no edit", () => {
    expect(applyEdits("abc", [])).toBe("abc");
  });
});

describe("scanSource", () => {
  test("reads a character reference as one character", () => {
    expect(chars("a&#64;b", 0, 7)).toEqual(["a", "@", "b"]);
  });

  test("gives the range of the source for each character", () => {
    expect(
      scanSource("a&#64;b", { start: 0, end: 7 }).map((item) => [
        item.start,
        item.end,
      ]),
    ).toEqual([
      [0, 1],
      [1, 6],
      [6, 7],
    ]);
  });

  test("reads a backslash before a symbol as the symbol", () => {
    expect(chars("\\@\\_", 0, 4)).toEqual(["@", "_"]);
  });

  test("reads a backslash before a letter as two characters", () => {
    expect(chars("\\a", 0, 2)).toEqual(["\\", "a"]);
  });

  test("reads a reference of a name that nobody knows as its own characters", () => {
    expect(chars("&nope;", 0, 6).join("")).toBe("&nope;");
  });

  test("does not read a numeric reference without a semicolon in Markdown", () => {
    expect(chars("&#64o", 0, 5).join("")).toBe("&#64o");
  });

  test.each([
    ["a null", "&#0;"],
    ["a vertical tab", "&#11;"],
    ["a control character", "&#20;"],
    ["a delete character", "&#127;"],
    ["a C1 control", "&#x80;"],
    ["a surrogate", "&#xD800;"],
    ["a non-character in the Arabic block", "&#xFDD0;"],
    ["a non-character at the end of a plane", "&#x1FFFF;"],
    ["a non-character before the end of a plane", "&#x1FFFE;"],
    ["a code point that does not exist", "&#x110000;"],
  ])(
    "reads a numeric reference to %s as the replacement character",
    (_name, reference) => {
      expect(chars(reference, 0, reference.length)).toEqual([
        String.fromCodePoint(0xff_fd),
      ]);
    },
  );

  test.each([
    ["a tab", "&#9;", "\t"],
    ["a line feed", "&#10;", "\n"],
    ["a carriage return", "&#13;", "\r"],
    ["a space", "&#32;", " "],
    ["a letter", "&#x41;", "A"],
    ["a tilde", "&#126;", "~"],
    ["a no-break space", "&#160;", String.fromCodePoint(0xa0)],
  ])(
    "reads a numeric reference to %s as the character",
    (_name, reference, expected) => {
      expect(chars(reference, 0, reference.length)).toEqual([expected]);
    },
  );

  test("reads only the given range", () => {
    expect(chars("ab&#64;cd", 2, 7)).toEqual(["@"]);
  });

  test("reads a reference that is not closed as its own characters", () => {
    expect(chars("&#x;", 0, 4).join("")).toBe("&#x;");
  });

  test.each([
    ["at sign", "&commat;", "@"],
    ["underscore", "&lowbar;", "_"],
    ["slash", "&sol;", "/"],
    ["backslash", "&bsol;", "\\"],
    ["period", "&period;", "."],
  ])("reads the reference of a %s", (_name, reference, expected) => {
    expect(chars(reference, 0, reference.length)).toEqual([expected]);
  });

  test("reads a reference of two letters as two characters of the same range", () => {
    expect(
      scanSource("&fjlig;", { start: 0, end: 7 }).map((item) => [
        item.char,
        item.start,
        item.end,
      ]),
    ).toEqual([
      ["f", 0, 7],
      ["j", 0, 7],
    ]);
  });

  test("gives the range of a character that takes two code units", () => {
    expect(
      scanSource("\u{1F600}a", { start: 0, end: 3 }).map((item) => [
        item.start,
        item.end,
      ]),
    ).toEqual([
      [0, 2],
      [2, 3],
    ]);
  });
});

describe("decodedText", () => {
  test("gives the text as it is drawn", () => {
    expect(decodedText("a&#64;\\_b", { start: 0, end: 9 })).toBe("a@_b");
  });
});

describe("mentionWords", () => {
  test.each([
    ["a name", "hi @octocat now", "@octocat"],
    ["a scope", "@acme/web", "@acme/web"],
    ["a package with a version", "see react@18.", "react@18"],
    ["a dotted word", "x user.name@host y", "user.name@host"],
    ["a word that a symbol leads", "(@octocat)", "@octocat"],
    ["an underscore", "@_x", "@_x"],
    ["a tilde", "~/@x", "~/@x"],
    ["a leading slash", "/@x", "@x"],
    ["a trailing dash", "@x-", "@x"],
  ])("finds %s", (_name, text, expected) => {
    expect(words(text).map((word) => word.word)).toEqual([expected]);
  });

  test.each([
    ["an at sign alone", "a @ b"],
    ["an at sign at the end", "a@"],
    ["an at sign before a symbol", "@-x @.x @/x"],
    ["no at sign", "hello world"],
    ["a reference that is not a word", "&nope;@"],
  ])("finds nothing in %s", (_name, text) => {
    expect(words(text)).toEqual([]);
  });

  test("gives the range of the source", () => {
    expect(words("x &#64;a y")).toEqual([{ from: 2, to: 8, word: "@a" }]);
  });

  test("gives the word as it is drawn", () => {
    expect(words("\\@a")[0]?.word).toBe("@a");
  });

  test("finds every word", () => {
    expect(words("@a and @b").map((word) => word.word)).toEqual(["@a", "@b"]);
  });

  test("reads the letters of a reference as a part of a word", () => {
    expect(words("&fjlig;@a").map((word) => word.word)).toEqual(["fj@a"]);
  });

  test("finds the word after a reference that nobody knows", () => {
    expect(words("&NotEqualTilde;@a").map((word) => word.word)).toEqual(["@a"]);
  });
});

describe("MENTION_SHAPE", () => {
  test("matches an at sign and a letter", () => {
    expect(MENTION_SHAPE.test("a@b")).toBe(true);
  });

  test("does not match an at sign and a dot", () => {
    expect(MENTION_SHAPE.test("@.")).toBe(false);
  });
});

describe("codeSpan", () => {
  test("wraps a text", () => {
    expect(codeSpan("@a", "`")).toBe("`@a`");
  });

  test("pads a text that starts with a backtick", () => {
    expect(codeSpan("`a", "``")).toBe("`` `a ``");
  });

  test("pads a text that ends with a backtick", () => {
    expect(codeSpan("a`", "``")).toBe("`` a` ``");
  });
});
