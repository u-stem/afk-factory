import { describe, expect, test } from "bun:test";

import { msUntilNextMinute } from "@/client/lib/minute-clock";

describe("msUntilNextMinute", () => {
  test.each([
    ["in the middle of a minute", 60_000 + 45_000, 15_000],
    ["one millisecond before the boundary", 119_999, 1],
    ["exactly on the boundary", 120_000, 60_000],
  ])("returns the wait to the next boundary (%s)", (_case, now, expected) => {
    expect(msUntilNextMinute(now)).toBe(expected);
  });
});
