import { describe, expect, test } from "bun:test";

import {
  acceptsStartAfter,
  START_AFTER_MAX_AHEAD_MS,
  waitsForStartAfter,
} from "@/server/domain/start-after";

const NOW = new Date("2026-12-22T00:00:00.000Z");
const ahead = (ms: number) => new Date(NOW.getTime() + ms);

describe("waitsForStartAfter", () => {
  test.each([
    ["no time", null, false],
    ["a field left out", undefined, false],
    ["a time ahead", ahead(1), true],
    ["the very time", NOW, false],
    ["a time that passed", ahead(-1), false],
  ])("tells whether an item waits (%s)", (_case, startAfter, expected) => {
    expect(waitsForStartAfter(startAfter, NOW)).toBe(expected);
  });
});

describe("acceptsStartAfter", () => {
  test.each([
    ["a time that passed", ahead(-1), false],
    ["the very time", NOW, false],
    ["the next moment", ahead(1), true],
    ["the farthest time", ahead(START_AFTER_MAX_AHEAD_MS), true],
    ["a time beyond the farthest", ahead(START_AFTER_MAX_AHEAD_MS + 1), false],
    ["a time that cannot be read", new Date(Number.NaN), false],
  ])(
    "tells whether a new time is taken (%s)",
    (_case, startAfter, expected) => {
      expect(acceptsStartAfter(startAfter, NOW)).toBe(expected);
    },
  );
});
