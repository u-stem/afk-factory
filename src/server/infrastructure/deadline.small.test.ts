import { describe, expect, test } from "bun:test";

import { remainingMs } from "@/server/infrastructure/deadline";

describe("remainingMs", () => {
  test("returns the time left before the deadline", () => {
    expect(remainingMs(1000, 400)).toBe(600);
  });

  test.each([
    ["at the deadline", 1000],
    ["past the deadline", 1005],
  ])("reports that no time is left (%s)", (_case, now) => {
    expect(remainingMs(1000, now)).toBeUndefined();
  });
});
