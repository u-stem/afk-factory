import { describe, expect, test } from "bun:test";

import {
  canShowMore,
  doneEmptyText,
  nextDoneLimit,
  parseDoneLimit,
  unfinishedCountOf,
  unfinishedEmptyText,
} from "@/client/features/work-items/lib/work-item-views";

const ITEMS = [{ productId: "p" }, { productId: null }, { productId: "p" }];

describe("unfinishedCountOf", () => {
  test.each([
    ["every product", undefined, 3],
    ["one product", "p", 2],
    ["a product without items", "q", 0],
  ])("counts the unfinished items (%s)", (_case, productId, expected) => {
    expect(unfinishedCountOf(ITEMS, productId)).toBe(expected);
  });
});

describe("unfinishedEmptyText", () => {
  test.each([
    ["all, nothing finished", false, 0, "作業項目はまだありません。"],
    ["all, some finished", false, 2, "未完了の作業項目はありません。"],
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
      "このプロダクトの未完了の作業項目はありません。",
    ],
  ])("tells what is missing (%s)", (_case, inProduct, doneCount, expected) => {
    expect(unfinishedEmptyText(inProduct, doneCount)).toBe(expected);
  });
});

describe("doneEmptyText", () => {
  test.each([
    ["all", false, "完了した作業項目はまだありません。"],
    ["product", true, "このプロダクトの完了した作業項目はまだありません。"],
  ])("tells that nothing has finished (%s)", (_case, inProduct, expected) => {
    expect(doneEmptyText(inProduct)).toBe(expected);
  });
});

describe("parseDoneLimit", () => {
  test.each([1, 100, 1000])("reads a count within the bounds (%p)", (value) => {
    expect(parseDoneLimit(value)).toBe(value);
  });

  test.each([
    ["missing", undefined],
    ["zero", 0],
    ["negative", -50],
    ["fraction", 50.5],
    ["over the maximum", 1001],
    ["text", "100"],
  ])("ignores a count it cannot use (%s)", (_case, value) => {
    expect(parseDoneLimit(value)).toBeUndefined();
  });
});

describe("nextDoneLimit", () => {
  test.each([
    ["first page", 50, 100],
    ["odd count", 73, 123],
    ["near the maximum", 980, 1000],
  ])("adds one page up to the maximum (%s)", (_case, limit, expected) => {
    expect(nextDoneLimit(limit)).toBe(expected);
  });
});

describe("canShowMore", () => {
  test.each([
    ["more follow", true, 50, true],
    ["nothing follows", false, 50, false],
    ["at the maximum", true, 1000, false],
  ])("tells whether to offer more (%s)", (_case, hasMore, limit, expected) => {
    expect(canShowMore(hasMore, limit)).toBe(expected);
  });
});
