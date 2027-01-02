import { describe, expect, test } from "bun:test";

import { expectForAll } from "@tools/test-support/property.test-support";
import { array, constantFrom, tuple } from "fast-check";

import {
  hiddenCharacterRuns,
  showHiddenCharacters,
  showHiddenCharactersOfSides,
} from "@/server/domain/hidden-characters";

describe("hiddenCharacterRuns", () => {
  test.each([
    ["a direction override", "\u202e"],
    ["a zero-width space", "\u200b"],
    ["a byte order mark", "\ufeff"],
    ["a variation selector", "\ufe01"],
    ["a supplementary variation selector", "\u{e0100}"],
    ["a tag character", "\u{e0041}"],
    ["a Hangul filler", "\u3164"],
    ["a combining grapheme joiner", "\u034f"],
    ["a braille blank", "\u2800"],
    ["a line separator", "\u2028"],
    ["an escape character", "\u001b"],
    ["a NUL", "\u0000"],
    ["a carriage return without a line feed", "\r"],
    ["an object replacement character", "\ufffc"],
    ["a compatibility ideograph without a glyph on macOS", "\ufa2e"],
  ])("finds %s", (_case, hidden) => {
    expect(hiddenCharacterRuns(`a${hidden}b`)).toEqual([
      { index: 1, text: hidden },
    ]);
  });

  test("joins characters in a row into one run", () => {
    expect(hiddenCharacterRuns("a\u200b\u202eb\u200bc")).toEqual([
      { index: 1, text: "\u200b\u202e" },
      { index: 4, text: "\u200b" },
    ]);
  });

  test.each([
    ["Japanese", "調べた、値"],
    ["line feeds, CRLF and tabs", "a\r\n\tb\n"],
    ["an emoji with its selector", "\u2764\ufe0f"],
    ["an emoji family", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}"],
    ["a keycap", "1\ufe0f\u20e3"],
    ["a symbol with the selector of the text style", "\u21a9\ufe0e"],
    ["an emoji with the selector of the text style", "\u231a\ufe0e"],
  ])("finds nothing in %s", (_case, text) => {
    expect(hiddenCharacterRuns(text)).toEqual([]);
  });

  test.each([
    ["a second selector after an emoji", "\u2764\ufe0f\ufe0f", 2],
    ["a selector after a letter", "a\ufe0f", 1],
    ["a selector of the text style after a digit", "1\ufe0e", 1],
    ["a joiner with no emoji after it", "\u{1f468}\u200d", 2],
  ])("finds %s", (_case, text, index) => {
    expect(hiddenCharacterRuns(text).map((run) => run.index)).toEqual([index]);
  });
});

describe("showHiddenCharacters", () => {
  test("writes a hidden character as a mark", () => {
    expect(showHiddenCharacters("a\u202eb")).toEqual({
      text: "a<hidden U+202E>b",
      count: 1,
    });
  });

  test("pads a small code point to four digits", () => {
    expect(showHiddenCharacters("\u001b").text).toBe("<hidden U+001B>");
  });

  test("writes a run of four characters in full", () => {
    expect(
      showHiddenCharacters("\u{e0100}\u{e0101}\u{e0102}\u{e0103}"),
    ).toEqual({ text: "<hidden U+E0100 U+E0101 U+E0102 U+E0103>", count: 4 });
  });

  test("writes only the first characters of a longer run and counts the rest", () => {
    expect(showHiddenCharacters("\u{e0100}".repeat(4000))).toEqual({
      text: "<hidden U+E0100 U+E0100 U+E0100 U+E0100 and 3996 more>",
      count: 4000,
    });
  });

  test("returns a text without hidden characters as it is", () => {
    expect(showHiddenCharacters("値 \u2764\ufe0f\r\n")).toEqual({
      text: "値 \u2764\ufe0f\r\n",
      count: 0,
    });
  });
});

describe("showHiddenCharactersOfSides", () => {
  test("writes the characters of both sides as marks", () => {
    expect(showHiddenCharactersOfSides("a\u200b", "a\u202e")).toEqual({
      before: "a<hidden U+200B>",
      after: "a<hidden U+202E>",
      hiddenAfter: true,
    });
  });

  test("numbers long runs that begin with the same characters", () => {
    const start = "\u{e0100}".repeat(4);

    expect(
      showHiddenCharactersOfSides(`${start}\u{e0101}`, `${start}\u{e0102}`),
    ).toEqual({
      before: "<hidden U+E0100 U+E0100 U+E0100 U+E0100 and 1 more, #1>",
      after: "<hidden U+E0100 U+E0100 U+E0100 U+E0100 and 1 more, #2>",
      hiddenAfter: true,
    });
  });

  test("gives the same long run the same number on both sides", () => {
    const run = "\u{e0100}".repeat(5);
    const { before, after } = showHiddenCharactersOfSides(run, run);

    expect(after).toBe(before);
  });

  test("keeps a text that looks like a mark apart from a real one", () => {
    expect(showHiddenCharactersOfSides("a<hidden U+200B>", "a\u200b")).toEqual({
      before: "a<literal hidden U+200B>",
      after: "a<hidden U+200B>",
      hiddenAfter: true,
    });
  });

  test("returns the sides without hidden characters as they are", () => {
    expect(
      showHiddenCharactersOfSides("a<hidden U+200B>", "a<hidden U+202E>"),
    ).toEqual({
      before: "a<hidden U+200B>",
      after: "a<hidden U+202E>",
      hiddenAfter: false,
    });
  });

  test("tells no hidden character when the change takes it away", () => {
    expect(showHiddenCharactersOfSides("a\u200b", "a")).toEqual({
      before: "a<hidden U+200B>",
      after: "a",
      hiddenAfter: false,
    });
  });

  test.each([
    ["before", null, "a", { before: null, after: "a", hiddenAfter: false }],
    ["after", "a", null, { before: "a", after: null, hiddenAfter: false }],
  ])("leaves the missing side empty (%s)", (_case, before, after, shown) => {
    expect(showHiddenCharactersOfSides(before, after)).toEqual(shown);
  });

  test("never makes two different texts look the same", async () => {
    const piece = constantFrom(
      "a",
      "<",
      "hidden ",
      "<hidden U+200B>",
      "<literal hidden U+200B>",
      "\u200b",
      "\u202e",
      "\u200b".repeat(4),
      "\u{1f468}",
      "\u200d",
    );
    const text = array(piece, { maxLength: 4 }).map((pieces) =>
      pieces.join(""),
    );

    // 別々に作った2つの文は、ほとんど似ないので、1か所だけが違う文を比べる。
    await expectForAll(
      tuple(text, piece, piece, text),
      ([start, old, now, end]) => {
        const before = start + old + end;
        const after = start + now + end;
        const shown = showHiddenCharactersOfSides(before, after);
        return (shown.before === shown.after) === (before === after);
      },
    );
  });
});
