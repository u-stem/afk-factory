import { describe, expect, test } from "bun:test";

import { budgetsOf, overLimitMessages, sizesTable } from "./report";

const budget = (length: number, limit: number) => ({
  name: "implementPrompt",
  length,
  limit,
});

describe("budgetsOf", () => {
  test.each([
    ["with its limit", { implementPrompt: 100 }, 100],
    ["with no room when the limit is missing", {}, 0],
  ])("lists a target %s", (_case, limits, limit) => {
    expect(budgetsOf(new Map([["implementPrompt", 90]]), limits)).toEqual([
      budget(90, limit),
    ]);
  });
});

describe("overLimitMessages", () => {
  test("says nothing about a target at its limit", () => {
    expect(overLimitMessages([budget(100, 100)])).toEqual([]);
  });

  test("tells the name, the length, the limit and the way to fix", () => {
    expect(overLimitMessages([budget(101, 100)])).toEqual([
      "implementPrompt: 今の長さは101文字で、上限の100文字を超えています。要らない指示を、丸ごと消せないかを考えてください。言い回しは縮めないでください。要る指示だけで超えるなら、tools/prompt-budget/limits.ts の値の隣のコメントに理由を書いて、上限を上げてください。",
    ]);
  });
});

describe("sizesTable", () => {
  test("aligns the targets and ends with CLAUDE.md, which has no limit", () => {
    expect(sizesTable([budget(90, 100)], 12_345)).toBe(
      [
        "対象              長さ  上限",
        "implementPrompt     90   100",
        "CLAUDE.md        12345  なし",
      ].join("\n"),
    );
  });
});
