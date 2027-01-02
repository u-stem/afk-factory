import { describe, expect, test } from "bun:test";

import { nextBarShrink, wideAt } from "@/client/lib/bar-shrink";

const END = 2000;

// 位置を順にたどった後に、縮んでいるか。
function smallAfter(positions: readonly number[], end = END): boolean {
  return positions.reduce((state, y) => nextBarShrink(state, y, end), wideAt(0))
    .small;
}

describe("nextBarShrink", () => {
  test.each([
    ["shrinks after a move down", [12], true],
    ["keeps its size while the finger trembles", [11], false],
    ["adds up small moves down", [5, 10, 15], true],
    ["measures the move down from the highest place", [400, 300, 311], false],
    ["widens after a small move up", [400, 388], false],
    ["stays small while the finger trembles", [400, 389], true],
    ["measures the move up from the lowest place", [400, 800, 789], true],
    ["is wide at the top, however short the way was", [12, 0], false],
    ["is wide above the top, where iOS bounces", [12, -40], false],
    ["stays small while iOS bounces back at the end", [1990, 2080, 2000], true],
  ])("%s", (_name, positions, expected) => {
    expect(smallAfter(positions)).toBe(expected);
  });

  test("does not shrink on a page that hardly scrolls", () => {
    expect(smallAfter([12, 159], 159)).toBe(false);
  });

  test("keeps its size while a page that is read to its end grows", () => {
    const atEnd = nextBarShrink(wideAt(END), END, END);

    expect(nextBarShrink(atEnd, END + 400, END + 400).small).toBe(false);
  });

  test("stays small while a page that is read to its end grows", () => {
    const atEnd = nextBarShrink(wideAt(0), END, END);

    expect(nextBarShrink(atEnd, END + 400, END + 400).small).toBe(true);
  });
});
