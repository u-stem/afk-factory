import { describe, expect, test } from "bun:test";

import { formatMinutes, formatUsd, runTimeText } from "@/shared/duration";

const MINUTE = 60_000;

describe("formatMinutes", () => {
  test.each([
    ["zero", 0, "1 分未満"],
    ["just under a minute", MINUTE - 1, "1 分未満"],
    ["negative after a clock skew", -5 * MINUTE, "1 分未満"],
    ["exactly a minute", MINUTE, "1 分"],
    ["minutes with seconds left over", 12 * MINUTE + 59_999, "12 分"],
    ["just under an hour", 60 * MINUTE - 1, "59 分"],
    ["exactly an hour", 60 * MINUTE, "1 時間"],
    ["hours and minutes", 65 * MINUTE, "1 時間 5 分"],
    ["several hours", 150 * MINUTE, "2 時間 30 分"],
  ])("writes the duration in whole minutes (%s)", (_case, ms, expected) => {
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
    ).toBe("4 分");
  });

  test("says nothing about the pause of a running run", () => {
    expect(
      runTimeText(
        run({ result: "running", finishedAt: null, pausedMs: 3 * MINUTE }),
        START_MS + 10 * MINUTE,
      ),
    ).toBe("7 分");
  });

  test("uses the active time of a paused run", () => {
    expect(
      runTimeText(
        run({ result: "paused", finishedAt: null }),
        START_MS + 120 * MINUTE,
      ),
    ).toBe("1 分");
  });

  test.each<[string, "succeeded" | "failed" | "canceled"]>([
    ["succeeded", "succeeded"],
    ["failed", "failed"],
    ["canceled", "canceled"],
  ])(
    "counts a finished run from the start to the end (%s)",
    (_case, result) => {
      expect(runTimeText(run({ result }), START_MS + 600 * MINUTE)).toBe(
        "6 分",
      );
    },
  );

  test("tells the paused time of a finished run", () => {
    expect(runTimeText(run({ pausedMs: 233_062 }), START_MS)).toBe(
      "6 分（うち一時停止 3 分）",
    );
  });

  test("leaves out a pause shorter than a minute", () => {
    expect(runTimeText(run({ pausedMs: MINUTE - 1 }), START_MS)).toBe("6 分");
  });

  test("tells a pause of exactly a minute", () => {
    expect(runTimeText(run({ pausedMs: MINUTE }), START_MS)).toBe(
      "6 分（うち一時停止 1 分）",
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
    ).toBe("3 時間 20 分（うち一時停止 2 時間 5 分）");
  });
});

describe("formatUsd", () => {
  test.each([
    ["cents", 1.23, "$1.23"],
    ["zero", 0, "$0.00"],
    ["a whole amount", 5, "$5.00"],
    ["more than two decimals", 0.456, "$0.46"],
  ])("writes the amount with two decimals (%s)", (_case, amount, expected) => {
    expect(formatUsd(amount)).toBe(expected);
  });
});
