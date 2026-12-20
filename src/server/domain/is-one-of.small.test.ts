import { describe, expect, test } from "bun:test";

import { isOneOf } from "@/server/domain/is-one-of";

const COLORS = ["red", "green"] as const;

describe("isOneOf", () => {
  test("一覧にある値は真", () => {
    expect(isOneOf(COLORS, "green")).toBe(true);
  });

  test("一覧にない文字列は偽", () => {
    expect(isOneOf(COLORS, "blue")).toBe(false);
  });

  test("文字列でない値は偽", () => {
    expect(isOneOf(COLORS, 1)).toBe(false);
  });

  test("一覧にある数は真", () => {
    expect(isOneOf([1, 2, 3], 2)).toBe(true);
  });

  test("一覧が空なら偽", () => {
    expect(isOneOf([], "red")).toBe(false);
  });
});
