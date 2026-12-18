import { describe, expect, test } from "bun:test";

import { holdActive, holdFor } from "@/server/domain/factory-hold";

const NOW_MS = Date.parse("2026-12-18T09:00:00.000Z");

describe("holdActive", () => {
  test.each([
    ["no hold", null, false],
    ["a deadline ahead", { untilMs: NOW_MS + 1000 }, true],
    ["a deadline right now", { untilMs: NOW_MS }, false],
    ["a deadline behind", { untilMs: NOW_MS - 1000 }, false],
  ])("is decided by the deadline: %s", (_case, hold, expected) => {
    expect(holdActive(hold, NOW_MS)).toBe(expected);
  });
});

describe("holdFor", () => {
  test("ends the given seconds after now", () => {
    expect(holdFor(NOW_MS, 90)).toEqual({ untilMs: NOW_MS + 90_000 });
  });
});
