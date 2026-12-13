import { describe, expect, test } from "bun:test";

import {
  selectionAfterKey,
  slotIndexOf,
} from "@/client/features/stats/lib/chart-selection";

describe("selectionAfterKey", () => {
  test("starts from the first bucket with the right arrow when nothing is selected", () => {
    expect(selectionAfterKey(undefined, "ArrowRight", 5)).toEqual({
      handled: true,
      selected: 0,
    });
  });

  test("starts from the last bucket with the left arrow when nothing is selected", () => {
    expect(selectionAfterKey(undefined, "ArrowLeft", 5)).toEqual({
      handled: true,
      selected: 4,
    });
  });

  test("moves to the next bucket with the right arrow", () => {
    expect(selectionAfterKey(1, "ArrowRight", 5).selected).toBe(2);
  });

  test("moves to the previous bucket with the left arrow", () => {
    expect(selectionAfterKey(3, "ArrowLeft", 5).selected).toBe(2);
  });

  test("stays at the last bucket at the right end", () => {
    expect(selectionAfterKey(4, "ArrowRight", 5).selected).toBe(4);
  });

  test("stays at the first bucket at the left end", () => {
    expect(selectionAfterKey(0, "ArrowLeft", 5).selected).toBe(0);
  });

  test("jumps to the first bucket with Home", () => {
    expect(selectionAfterKey(3, "Home", 5).selected).toBe(0);
  });

  test("jumps to the last bucket with End", () => {
    expect(selectionAfterKey(1, "End", 5).selected).toBe(4);
  });

  test("clears the selection with Escape", () => {
    expect(selectionAfterKey(3, "Escape", 5)).toEqual({
      handled: true,
      selected: undefined,
    });
  });

  test("leaves Escape unhandled when nothing is selected", () => {
    expect(selectionAfterKey(undefined, "Escape", 5).handled).toBe(false);
  });

  test("leaves other keys unhandled", () => {
    expect(selectionAfterKey(2, "Tab", 5)).toEqual({
      handled: false,
      selected: 2,
    });
  });

  test("handles nothing when there are no buckets", () => {
    expect(selectionAfterKey(undefined, "ArrowRight", 0).handled).toBe(false);
  });
});

describe("slotIndexOf", () => {
  test("reads the index of a slot", () => {
    expect(slotIndexOf("3", 5)).toBe(3);
  });

  test.each([
    ["nothing", undefined],
    ["text", "abc"],
    ["a negative number", "-1"],
    ["a number past the end", "5"],
    ["a fraction", "1.5"],
  ])(
    "returns undefined for a value that is not a slot (%s)",
    (_case, value) => {
      expect(slotIndexOf(value, 5)).toBeUndefined();
    },
  );
});
