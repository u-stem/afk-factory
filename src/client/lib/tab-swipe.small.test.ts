import { describe, expect, test } from "bun:test";

import {
  bodyOffset,
  completesSwipe,
  landingOf,
  neighbourOf,
  slideDuration,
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
    ["a slanting move of a thumb", 40, 36, "sideways"],
    ["a move halfway between the two", 30, 30, "other"],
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
    ["a long slow move", -78, 0, true],
    ["a shorter slow move", -77, 0, false],
    ["a short flick", -16, -0.3, true],
    ["a flick too short to be meant", -15, -2, false],
    ["a short move that is not a flick", -60, -0.29, false],
    ["a flick back to where it began", -60, 1, false],
  ])("%s", (_name, dx, velocity, expected) => {
    expect(completesSwipe(dx, velocity, WIDTH)).toBe(expected);
  });
});

describe("slideDuration", () => {
  test.each([
    ["a slow finger", 300, 0.1, 320],
    ["a flick goes on at the speed of the finger", 200, -2, 225],
    ["a hard flick", 200, 9, 160],
  ])("%s", (_name, distance, velocity, expected) => {
    expect(slideDuration(distance, velocity)).toBe(expected);
  });
});

describe("landingOf", () => {
  test.each([
    [
      "keeps the page while the tabs are in sight",
      { pinned: 56, top: 335, scrolled: 20 },
      { top: 335, hidden: 0, scroll: 20 },
    ],
    [
      "starts the next tab under the bar when the tabs are above it",
      { pinned: 56, top: -900, scrolled: 1291 },
      { top: 56, hidden: 956, scroll: 335 },
    ],
    [
      "starts the next tab at the top of the window when the bar is gone too",
      { pinned: -800, top: -600, scrolled: 900 },
      { top: 0, hidden: 600, scroll: 300 },
    ],
  ])("%s", (_name, place, expected) => {
    expect(landingOf(place)).toEqual(expected);
  });
});
