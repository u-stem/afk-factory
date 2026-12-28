import { describe, expect, test } from "bun:test";

import { doneEmptyText, unfinishedEmptyText } from "@/shared/empty-text";

describe("unfinishedEmptyText", () => {
  test.each([
    ["all, nothing finished", false, 0, "タスクはまだありません。"],
    ["all, some finished", false, 2, "終わっていないタスクはありません。"],
    [
      "product, nothing finished",
      true,
      0,
      "このプロダクトのタスクはまだありません。",
    ],
    [
      "product, some finished",
      true,
      2,
      "このプロダクトの終わっていないタスクはありません。",
    ],
  ])("tells what is missing (%s)", (_case, inProduct, doneCount, expected) => {
    expect(unfinishedEmptyText(inProduct, doneCount)).toBe(expected);
  });
});

describe("doneEmptyText", () => {
  test.each([
    ["all", false, "終了したタスクはまだありません。"],
    ["product", true, "このプロダクトの終了したタスクはまだありません。"],
  ])("tells that nothing has finished (%s)", (_case, inProduct, expected) => {
    expect(doneEmptyText(inProduct)).toBe(expected);
  });
});
