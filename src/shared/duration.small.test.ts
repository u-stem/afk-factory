import { describe, expect, test } from "bun:test";

import {
  formatMinutes,
  formatSeconds,
  formatUsd,
  runTimeText,
} from "@/shared/duration";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatSeconds", () => {
  test.each([
    [0, "0秒"],
    [59_999, "59秒"],
    [60_000, "1分0秒"],
    [108_000, "1分48秒"],
    [61 * MINUTE, "61分0秒"],
  ])("writes %d ms as %s", (ms, expected) => {
    expect(formatSeconds(ms)).toBe(expected);
  });
});

describe("formatMinutes", () => {
  test.each([
    ["zero", 0, "1分未満"],
    ["just under a minute", MINUTE - 1, "1分未満"],
    ["negative after a clock skew", -5 * MINUTE, "1分未満"],
    ["exactly a minute", MINUTE, "1分"],
    ["minutes with seconds left over", 12 * MINUTE + 59_999, "12分"],
    ["just under an hour", 60 * MINUTE - 1, "59分"],
    ["exactly an hour", 60 * MINUTE, "1時間"],
    ["hours and minutes", 65 * MINUTE, "1時間5分"],
    ["several hours", 150 * MINUTE, "2時間30分"],
    ["just under a day", DAY - 1, "23時間59分"],
    ["exactly a day", DAY, "1日"],
    ["a day with only minutes left over", DAY + 59 * MINUTE, "1日"],
    ["a day and an hour", DAY + HOUR, "1日1時間"],
    ["days and hours without the minutes", 52 * HOUR + 41 * MINUTE, "2日4時間"],
    ["just under two days", 2 * DAY - 1, "1日23時間"],
    ["exactly two days", 2 * DAY, "2日"],
  ])("writes the duration (%s)", (_case, ms, expected) => {
    expect(formatMinutes(ms)).toBe(expected);
  });
});

describe("runTimeText", () => {
  const STARTED_AT = "2026-12-04T01:00:00.000Z";
  const START_MS = Date.parse(STARTED_AT);

  function run(over: Partial<Parameters<typeof runTimeText>[0]> = {}) {
    return {
      result: "succeeded" as const,
      startedAt: STARTED_AT,
      finishedAt: new Date(START_MS + 6 * MINUTE).toISOString(),
      activeMs: 104_190,
      pausedMs: 0,
      ...over,
    };
  }

  test("counts a running run from the start without the paused time", () => {
    expect(
      runTimeText(
        run({ result: "running", finishedAt: null, pausedMs: MINUTE }),
        START_MS + 5 * MINUTE,
      ),
    ).toBe("4分");
  });

  test("says nothing about the pause of a running run", () => {
    expect(
      runTimeText(
        run({ result: "running", finishedAt: null, pausedMs: 3 * MINUTE }),
        START_MS + 10 * MINUTE,
      ),
    ).toBe("7分");
  });

  test("uses the active time of a paused run", () => {
    expect(
      runTimeText(
        run({ result: "paused", finishedAt: null }),
        START_MS + 120 * MINUTE,
      ),
    ).toBe("1分");
  });

  test.each<[string, "succeeded" | "failed" | "canceled"]>([
    ["succeeded", "succeeded"],
    ["failed", "failed"],
    ["canceled", "canceled"],
  ])(
    "counts a finished run from the start to the end (%s)",
    (_case, result) => {
      expect(runTimeText(run({ result }), START_MS + 600 * MINUTE)).toBe("6分");
    },
  );

  test("tells the paused time of a finished run", () => {
    expect(runTimeText(run({ pausedMs: 233_062 }), START_MS)).toBe(
      "6分（うち一時停止3分）",
    );
  });

  test("leaves out a pause shorter than a minute", () => {
    expect(runTimeText(run({ pausedMs: MINUTE - 1 }), START_MS)).toBe("6分");
  });

  test("tells a pause of exactly a minute", () => {
    expect(runTimeText(run({ pausedMs: MINUTE }), START_MS)).toBe(
      "6分（うち一時停止1分）",
    );
  });

  test("writes hours for a long pause", () => {
    expect(
      runTimeText(
        run({
          finishedAt: new Date(START_MS + 200 * MINUTE).toISOString(),
          pausedMs: 125 * MINUTE,
        }),
        START_MS,
      ),
    ).toBe("3時間20分（うち一時停止2時間5分）");
  });
});

describe("formatUsd", () => {
  test.each([
    ["cents", 1.23, "$1.23"],
    ["zero", 0, "$0.00"],
    ["a whole amount", 5, "$5.00"],
    ["more than two decimals", 0.456, "$0.46"],
    ["thousands", 1144.98, "$1,144.98"],
  ])("writes the amount with two decimals (%s)", (_case, amount, expected) => {
    expect(formatUsd(amount)).toBe(expected);
  });
});
