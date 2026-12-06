import { describe, expect, test } from "bun:test";

import {
  joinTexts,
  locateLine,
  nonEmpty,
} from "@/server/infrastructure/gitleaks/stdin-text";

describe("joinTexts", () => {
  test("separates the texts with an empty line", () => {
    expect(joinTexts([{ text: "a" }, { text: "b\nc" }])).toBe("a\n\nb\nc");
  });
});

describe("locateLine", () => {
  // 標準入力の行: 1 "a1"、2 "a2"、3 区切り、4 "b1"、5 ""（b の末尾の改行）、6 区切り、7 "c1"
  const SEGMENTS: readonly [
    { readonly name: string; readonly text: string },
    ...{ readonly name: string; readonly text: string }[],
  ] = [
    { name: "a", text: "a1\na2" },
    { name: "b", text: "b1\n" },
    { name: "c", text: "c1" },
  ];

  test.each<[string, number, string, number]>([
    ["the first line", 1, "a", 1],
    ["the last line of the first text", 2, "a", 2],
    ["the first line of the second text", 4, "b", 1],
    ["the first line of the last text", 7, "c", 1],
    ["a separator line", 3, "a", 3],
  ])("finds the text and its line for %s", (_case, line, name, inner) => {
    const found = locateLine(SEGMENTS, line);

    expect([found.segment.name, found.line]).toEqual([name, inner]);
  });
});

describe("nonEmpty", () => {
  test.each<[string, readonly number[], boolean]>([
    ["no items", [], false],
    ["one item", [1], true],
  ])("tells whether there are items (%s)", (_case, items, expected) => {
    expect(nonEmpty(items)).toBe(expected);
  });
});
