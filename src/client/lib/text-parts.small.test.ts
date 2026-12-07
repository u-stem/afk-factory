import { describe, expect, test } from "bun:test";

import {
  code,
  partsKey,
  plain,
  quotedLabel,
  tight,
} from "@/client/lib/text-parts";

describe("partsKey", () => {
  test("片の境目が違う並びは、別の鍵になる", () => {
    expect(partsKey([plain("a"), plain("b")])).not.toBe(
      partsKey([plain("ab")]),
    );
  });

  test("同じ文字の並びは、同じ鍵になる", () => {
    expect(partsKey([plain("a"), code("b")])).toBe(
      partsKey([plain("a"), code("b")]),
    );
  });
});

describe("片の作り方", () => {
  test.each([
    ["plain", plain("x"), { text: "x", code: false }],
    ["tight", tight("x"), { text: "x", code: false, tight: true }],
    ["code", code("x"), { text: "x", code: true }],
    [
      "quotedLabel",
      quotedLabel("x"),
      { text: "「x」", code: false, nowrap: true },
    ],
  ])("%s", (_name, part, expected) => {
    expect(part).toEqual(expected);
  });
});
