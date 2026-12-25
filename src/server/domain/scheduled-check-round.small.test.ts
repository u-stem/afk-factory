import { describe, expect, test } from "bun:test";

import {
  isScheduledCheckDue,
  NO_STREAKS,
  type ScheduledCheckEnd,
  type ScheduledCheckStreaks,
  settleInterrupted,
  settleRound,
} from "@/server/domain/scheduled-check-round";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const LATER = new Date(NOW.getTime() + 1);
const NONE = { nextDueAt: null, requestedAt: null, retryAt: null };
const MINUTE = 60 * 1000;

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

describe("settleInterrupted", () => {
  test("tries again once, then waits for the next time", () => {
    const streaks = { ...NO_STREAKS, networkAttempts: 2, unverifiedRounds: 1 };
    const first = settleInterrupted(streaks);

    expect(first).toEqual({
      interruptions: 1,
      networkAttempts: 2,
      unverifiedRounds: 1,
      last: { outcome: "interrupted", reason: null, workItemId: null },
      retryInMs: 0,
      block: "keep",
    });
    expect(settleInterrupted(first)).toMatchObject({
      interruptions: 0,
      networkAttempts: 0,
      unverifiedRounds: 1,
      retryInMs: null,
    });
  });
});

describe("settleRound", () => {
  const BEFORE: ScheduledCheckStreaks = {
    interruptions: 1,
    networkAttempts: 1,
    unverifiedRounds: 1,
  };
  const settle = (end: ScheduledCheckEnd, streaks = BEFORE) =>
    settleRound(end, streaks, "daily");

  test.each(["passed", "same_as_declined"] as const)(
    "forgets everything that went on after a result (%s)",
    (kind) => {
      expect(settle({ kind })).toEqual({
        ...NO_STREAKS,
        last: { outcome: kind, reason: null, workItemId: null },
        retryInMs: null,
        block: null,
      });
    },
  );

  test("remembers the item that it added", () => {
    expect(settle({ kind: "item_added", workItemId: "w1" })).toEqual({
      ...NO_STREAKS,
      last: { outcome: "item_added", reason: null, workItemId: "w1" },
      retryInMs: null,
      block: null,
    });
  });

  test("keeps what it knew while the item of an earlier round is open", () => {
    expect(settle({ kind: "previous_open" })).toEqual({
      ...NO_STREAKS,
      unverifiedRounds: 1,
      last: { outcome: "previous_open", reason: null, workItemId: null },
      retryInMs: null,
      block: "keep",
    });
  });

  test("tells the user at once that it cannot run", () => {
    expect(settle({ kind: "cannot_run", reason: "timed_out" })).toEqual({
      ...NO_STREAKS,
      last: { outcome: "cannot_run", reason: "timed_out", workItemId: null },
      retryInMs: null,
      block: "cannot_run",
    });
  });

  test.each([
    [0, 1],
    [1, 5],
    [2, 15],
  ])(
    "tries again when it could not verify after %d tries, in %d minutes",
    (networkAttempts, minutes) => {
      expect(
        settle({ kind: "unverified" }, { ...BEFORE, networkAttempts }),
      ).toEqual({
        interruptions: 0,
        networkAttempts: networkAttempts + 1,
        unverifiedRounds: 1,
        last: { outcome: "unverified", reason: null, workItemId: null },
        retryInMs: minutes * MINUTE,
        block: "keep",
      });
    },
  );

  test.each([
    ["daily", 2, 3],
    ["weekly", 1, 2],
    ["monthly", 0, 1],
  ] as const)(
    "tells the user when the tries of enough times are used up (%s)",
    (cadence, unverifiedRounds, told) => {
      const usedUp = (rounds: number) =>
        settleRound(
          { kind: "unverified" },
          { ...NO_STREAKS, networkAttempts: 3, unverifiedRounds: rounds },
          cadence,
        );

      expect(usedUp(unverifiedRounds)).toEqual({
        interruptions: 0,
        networkAttempts: 0,
        unverifiedRounds: told,
        last: { outcome: "unverified", reason: null, workItemId: null },
        retryInMs: null,
        block: "unverified",
      });
      expect(usedUp(unverifiedRounds - 1).block).toBe("keep");
    },
  );

  test("does the same for an interruption as when the server starts", () => {
    expect(settle({ kind: "interrupted" })).toEqual(settleInterrupted(BEFORE));
  });

  test("keeps the last result when nothing ran", () => {
    expect(settle({ kind: "skipped" })).toEqual({
      ...NO_STREAKS,
      last: null,
      retryInMs: null,
      block: "keep",
    });
  });

  test("keeps everything, and starts over soon, when it is postponed", () => {
    expect(settle({ kind: "postponed" })).toEqual({
      ...BEFORE,
      last: null,
      retryInMs: 0,
      block: "keep",
    });
  });
});
