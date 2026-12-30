import { describe, expect, test } from "bun:test";

import {
  bodyOffset,
  completesSwipe,
  neighbourOf,
  startsAtEdge,
  swipeAxis,
} from "@/client/lib/tab-swipe";

const WIDTH = 390;

describe("startsAtEdge", () => {
  test.each([
    [0, true],
    [27, true],
    [28, false],
    [195, false],
    [362, false],
    [363, true],
  ])("a finger at %d of 390 is at the edge: %p", (x, expected) => {
    expect(startsAtEdge(x, WIDTH)).toBe(expected);
  });
});

describe("swipeAxis", () => {
  test.each([
    ["a resting finger", 3, 4, "undecided"],
    ["a swipe to the left", -40, 5, "sideways"],
    ["a swipe to the right", 40, -5, "sideways"],
    ["a scroll", 5, 40, "other"],
    ["a slanting move", 30, 30, "other"],
  ] as const)("%s", (_name, dx, dy, expected) => {
    expect(swipeAxis(dx, dy)).toBe(expected);
  });
});

describe("neighbourOf", () => {
  test.each([
    ["a move to the left leads to the next tab", -10, 0, 1],
    ["a move to the right leads to the tab before", 10, 1, 0],
    ["nothing is after the last tab", -10, 2, undefined],
    ["nothing is before the first tab", 10, 0, undefined],
  ])("%s", (_name, dx, current, expected) => {
    expect(neighbourOf(dx, current, 3)).toBe(expected);
  });
});

test("the body follows the finger towards a neighbour", () => {
  expect(bodyOffset(-100, true)).toBe(-100);
});

test("the body holds back where there is no neighbour", () => {
  expect(bodyOffset(-100, false)).toBeCloseTo(-18);
});

describe("completesSwipe", () => {
  test.each([
    ["a long slow move", -117, 0, true],
    ["a shorter slow move", -116, 0, false],
    ["a short flick", -24, -0.45, true],
    ["a flick too short to be meant", -23, -2, false],
    ["a short move that is not a flick", -60, -0.44, false],
    ["a flick back to where it began", -60, 1, false],
  ])("%s", (_name, dx, velocity, expected) => {
    expect(completesSwipe(dx, velocity, WIDTH)).toBe(expected);
  });
});
