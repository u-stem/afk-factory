import { describe, expect, test } from "bun:test";

import { findOverlap } from "@/server/domain/text-span";

describe("findOverlap", () => {
  const ranges = [
    { start: 2, end: 4 },
    { start: 6, end: 9 },
  ];

  test("finds the range that holds the position", () => {
    expect(findOverlap(ranges, 7, 8)).toEqual({ start: 6, end: 9 });
  });

  test("finds the first range that overlaps", () => {
    expect(findOverlap(ranges, 3, 7)).toEqual({ start: 2, end: 4 });
  });

  test("finds nothing between the ranges", () => {
    expect(findOverlap(ranges, 4, 6)).toBeUndefined();
  });

  test("finds nothing before the ranges", () => {
    expect(findOverlap(ranges, 0, 2)).toBeUndefined();
  });

  test("finds nothing after the ranges", () => {
    expect(findOverlap(ranges, 9, 12)).toBeUndefined();
  });

  test("finds nothing in no ranges", () => {
    expect(findOverlap([], 0, 1)).toBeUndefined();
  });

  test("treats an empty range as one character", () => {
    expect(findOverlap(ranges, 2, 2)).toEqual({ start: 2, end: 4 });
  });
});
