import { describe, expect, test } from "bun:test";

import { doneEmptyText, unfinishedEmptyText } from "@/shared/empty-text";

describe("unfinishedEmptyText", () => {
  test.each([
    ["all, nothing finished", false, 0, "作業項目はまだありません。"],
    ["all, some finished", false, 2, "終わっていない作業項目はありません。"],
    [
      "product, nothing finished",
      true,
      0,
      "このプロダクトの作業項目はまだありません。",
    ],
    [
      "product, some finished",
      true,
      2,
      "このプロダクトの終わっていない作業項目はありません。",
    ],
  ])("tells what is missing (%s)", (_case, inProduct, doneCount, expected) => {
    expect(unfinishedEmptyText(inProduct, doneCount)).toBe(expected);
  });
});

describe("doneEmptyText", () => {
  test.each([
    ["all", false, "終了した作業項目はまだありません。"],
    ["product", true, "このプロダクトの終了した作業項目はまだありません。"],
  ])("tells that nothing has finished (%s)", (_case, inProduct, expected) => {
    expect(doneEmptyText(inProduct)).toBe(expected);
  });
});
