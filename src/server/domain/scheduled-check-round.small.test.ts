import { describe, expect, test } from "bun:test";

import {
  afterInterruption,
  isScheduledCheckDue,
} from "@/server/domain/scheduled-check-round";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const LATER = new Date(NOW.getTime() + 1);
const NONE = { nextDueAt: null, requestedAt: null, retryAt: null };

describe("isScheduledCheckDue", () => {
  test.each([
    ["nothing", NONE, false],
    ["a time to come", { ...NONE, nextDueAt: LATER }, false],
    ["the time", { ...NONE, nextDueAt: NOW }, true],
    ["a request", { ...NONE, nextDueAt: LATER, requestedAt: NOW }, true],
    ["another try", { ...NONE, nextDueAt: LATER, retryAt: NOW }, true],
  ])("answers for %s", (_case, times, expected) => {
    expect(isScheduledCheckDue(times, NOW)).toBe(expected);
  });
});

describe("afterInterruption", () => {
  test("tries again once, then waits for the next time", () => {
    const first = afterInterruption(0, NOW);

    expect(first).toEqual({ retryAt: NOW, interruptions: 1 });
    expect(afterInterruption(first.interruptions, NOW)).toEqual({
      retryAt: null,
      interruptions: 0,
    });
  });
});
