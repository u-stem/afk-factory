import { describe, expect, test } from "bun:test";

import {
  joinTexts,
  locateLine,
  nonEmpty,
} from "@/server/infrastructure/gitleaks/stdin-text";

describe("joinTexts", () => {
  test("separates the texts with an empty line after a lead line", () => {
    expect(joinTexts([{ text: "a" }, { text: "b\nc" }])).toBe(
      "afk-factory leak scan\na\n\nb\nc",
    );
  });

  test("does not start with the text itself", () => {
    expect(joinTexts([{ text: "%PDF-1.4 notes" }]).startsWith("%PDF")).toBe(
      false,
    );
  });
});

describe("locateLine", () => {
  // 標準入力の行: 1 先頭の行、2 "a1"、3 "a2"、4 区切り、5 "b1"、6 ""（b の末尾の改行）、7 区切り、8 "c1"
  const SEGMENTS: readonly [
    { readonly name: string; readonly text: string },
    ...{ readonly name: string; readonly text: string }[],
  ] = [
    { name: "a", text: "a1\na2" },
    { name: "b", text: "b1\n" },
    { name: "c", text: "c1" },
  ];

  test.each<[string, number, string, number]>([
    ["the first line of the first text", 2, "a", 1],
    ["the last line of the first text", 3, "a", 2],
    ["the first line of the second text", 5, "b", 1],
    ["the first line of the last text", 8, "c", 1],
    ["a separator line", 4, "a", 3],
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
