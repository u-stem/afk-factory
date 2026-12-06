import { describe, expect, test } from "bun:test";

import {
  batchSegments,
  CANARY_RULE_ID,
  joinTexts,
  lineCount,
  locateLine,
  nonEmpty,
  STDIN_CONFIG,
} from "@/server/infrastructure/gitleaks/stdin-text";

describe("joinTexts", () => {
  const CANARY = "afk-factory-canary-3f9a1c5e7b2d4086a1e3c7f95b0d2a64";

  test("puts a canary line first, the texts apart by an empty line, and a canary line last", () => {
    expect(joinTexts([{ text: "a" }, { text: "b\nc" }])).toBe(
      `${CANARY}\na\n\nb\nc\n\n${CANARY}`,
    );
  });

  test("does not start with the text itself", () => {
    expect(joinTexts([{ text: "%PDF-1.4 notes" }]).startsWith("%PDF")).toBe(
      false,
    );
  });
});

describe("lineCount", () => {
  test("counts the line of the last canary", () => {
    expect(lineCount(joinTexts([{ text: "a" }, { text: "b\nc" }]))).toBe(7);
  });
});

describe("STDIN_CONFIG", () => {
  test("adds the canary rule to the default rules", () => {
    expect(STDIN_CONFIG).toContain(`id = "${CANARY_RULE_ID}"`);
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

describe("batchSegments", () => {
  // 1回の走査の入力の上限(64 KiB)。
  const LIMIT = 65_536;
  // 文が1つだけの入力のうち、文の外(見張りの行と区切り)のバイト数。
  const FRAME = joinTexts([{ text: "" }]).length;
  // 文を1つ足すと増える、区切りの空の行のバイト数。
  const SEPARATOR = 2;
  // 名前と、指定したバイト数の ASCII の文。
  const segment = (name: string, bytes: number) => ({
    name,
    text: "x".repeat(bytes),
  });
  const names = (
    batches: ReturnType<typeof batchSegments<{ name: string; text: string }>>,
  ) => batches?.map((batch) => batch.map((item) => item.name));

  test("puts texts that fit together into one batch", () => {
    const batches = batchSegments([
      segment("a", 10),
      segment("b", 20),
      segment("c", 30),
    ]);

    expect(names(batches)).toEqual([["a", "b", "c"]]);
  });

  test("starts a new batch when the next text would take the input over the limit", () => {
    const batches = batchSegments([
      segment("a", 40_000),
      segment("b", 30_000),
      segment("c", 20_000),
    ]);

    expect(names(batches)).toEqual([["a"], ["b", "c"]]);
  });

  test.each<[string, number, string[][]]>([
    ["exactly at the limit", 0, [["a", "b"]]],
    ["one byte over the limit", 1, [["a"], ["b"]]],
  ])(
    "splits the texts by whether the input would be %s",
    (_case, extra, expected) => {
      const rest = LIMIT - FRAME - SEPARATOR - 30_000;
      const batches = batchSegments([
        segment("a", 30_000),
        segment("b", rest + extra),
      ]);

      expect(names(batches)).toEqual(expected);
    },
  );

  test("keeps every batch input within the limit", () => {
    const batches = batchSegments([
      segment("0", 7_000),
      ...Array.from({ length: 49 }, (_, i) =>
        segment(String(i + 1), 7_001 + i),
      ),
    ]);

    expect(
      batches?.every(
        (batch) => new TextEncoder().encode(joinTexts(batch)).length <= LIMIT,
      ),
    ).toBe(true);
  });

  // 3 バイトの文字で、入力を上限に収まる最も長い文にする。
  const WIDE = Math.floor((LIMIT - FRAME) / 3);

  test.each<[string, string]>([
    ["exactly at the limit", "x".repeat(LIMIT - FRAME)],
    ["within the limit in multi-byte characters", "あ".repeat(WIDE)],
  ])("accepts a single text whose input is %s", (_case, text) => {
    expect(batchSegments([{ text }])).toEqual([[{ text }]]);
  });

  test.each<[string, readonly [{ text: string }, ...{ text: string }[]]]>([
    ["one byte over the limit", [{ text: "x".repeat(LIMIT - FRAME + 1) }]],
    ["over the limit only in bytes", [{ text: "あ".repeat(WIDE + 1) }]],
    [
      "over the limit after other texts",
      [{ text: "a" }, { text: "x".repeat(LIMIT) }],
    ],
  ])("rejects a single text that is %s", (_case, segments) => {
    expect(batchSegments(segments)).toBeUndefined();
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
