import { describe, expect, test } from "bun:test";

import {
  graphemeCount,
  longestFit,
  quotedText,
  shortenedQuotedText,
} from "@/client/lib/quoted-message";

const MESSAGE = { quoted: "注文の API", after: "を中止しました" };

describe("quotedText", () => {
  test("puts the name in brackets before the rest", () => {
    expect(quotedText(MESSAGE)).toBe("「注文の API」を中止しました");
  });
});

describe("graphemeCount", () => {
  test("counts a joined emoji as one character", () => {
    expect(graphemeCount("👨‍👩‍👧注文")).toBe(3);
  });
});

describe("shortenedQuotedText", () => {
  test.each([
    ["keeps the whole name", 7, "「注文の API」を中止しました"],
    ["keeps more than the name has", 9, "「注文の API」を中止しました"],
    [
      "puts the ellipsis right before the bracket",
      3,
      "「注文の…」を中止しました",
    ],
    ["keeps only the ellipsis", 0, "「…」を中止しました"],
  ] as const)("shortens the name (%s)", (_case, keep, expected) => {
    expect(shortenedQuotedText(MESSAGE, keep)).toBe(expected);
  });

  test("never splits a joined emoji", () => {
    expect(
      shortenedQuotedText({ quoted: "👨‍👩‍👧注文", after: "を削除しました" }, 1),
    ).toBe("「👨‍👩‍👧…」を削除しました");
  });
});

describe("longestFit", () => {
  test.each([
    ["everything fits", 10, 10],
    ["nothing fits", -1, 0],
    ["up to a limit", 4, 4],
  ] as const)(
    "finds the longest count that fits (%s)",
    (_case, limit, expected) => {
      expect(longestFit(10, (count) => count <= limit)).toBe(expected);
    },
  );
});
