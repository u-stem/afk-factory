import { describe, expect, test } from "bun:test";

import {
  averageText,
  durationParts,
  durationText,
  NO_VALUE,
  ratioRowText,
  ratioTile,
  usdText,
} from "@/client/features/stats/lib/stat-format";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("ratioTile", () => {
  test("shows a dash and no detail when nothing was counted", () => {
    expect(ratioTile({ numerator: 0, denominator: 0 })).toEqual({
      value: NO_VALUE,
      detail: undefined,
    });
  });

  test.each([
    ["one", { numerator: 1, denominator: 1 }, "1 / 1"],
    ["a few", { numerator: 2, denominator: 3 }, "2 / 3"],
    ["just under the threshold", { numerator: 0, denominator: 4 }, "0 / 4"],
  ])(
    "shows the count form with no detail for a small base (%s)",
    (_case, ratio, text) => {
      expect(ratioTile(ratio)).toEqual({
        value: [{ text, unit: false }],
        detail: undefined,
      });
    },
  );

  test("shows a percentage with the count as detail from five on", () => {
    expect(ratioTile({ numerator: 8, denominator: 12 })).toEqual({
      value: [
        { text: "67", unit: false },
        { text: "%", unit: true },
      ],
      detail: "8 / 12",
    });
  });

  test("starts the percentage at the threshold", () => {
    expect(ratioTile({ numerator: 1, denominator: 5 }).detail).toBe("1 / 5");
  });
});

describe("ratioRowText", () => {
  test.each([
    ["nothing counted", { numerator: 0, denominator: 0 }, "—"],
    ["a small base", { numerator: 2, denominator: 3 }, "2 / 3"],
    ["a large base", { numerator: 8, denominator: 12 }, "67%（8 / 12）"],
  ])("writes the ratio (%s)", (_case, ratio, text) => {
    expect(ratioRowText(ratio)).toBe(text);
  });
});

describe("durationText", () => {
  test.each([
    ["not given", null, "—"],
    ["under a minute", 20_000, "1 分未満"],
    ["a negative span from clock drift", -5_000, "1 分未満"],
    ["minutes", 42 * MINUTE, "42 分"],
    ["minutes rounded to the nearest", 42 * MINUTE + 40_000, "43 分"],
    ["an exact hour", HOUR, "1 時間"],
    ["a minute short of an hour rounds up", 59.6 * MINUTE, "1 時間"],
    ["hours and minutes", 5 * HOUR + 5 * MINUTE, "5 時間 5 分"],
    ["an exact day", DAY, "1 日"],
    ["days and hours", 2 * DAY + 3 * HOUR + 40 * MINUTE, "2 日 3 時間"],
  ])("writes %s", (_case, ms, text) => {
    expect(durationText(ms)).toBe(text);
  });
});

describe("durationParts", () => {
  test("separates amounts from units", () => {
    expect(durationParts(2 * DAY + 3 * HOUR)).toEqual([
      { text: "2", unit: false },
      { text: "日", unit: true },
      { text: "3", unit: false },
      { text: "時間", unit: true },
    ]);
  });

  test("shows a single dash when the number is not given", () => {
    expect(durationParts(null)).toEqual(NO_VALUE);
  });
});

describe("usdText", () => {
  test.each([
    ["not given", null, "—"],
    ["a cost", 2.314, "$2.31"],
  ])("writes %s", (_case, usd, text) => {
    expect(usdText(usd)).toBe(text);
  });
});

describe("averageText", () => {
  test.each([
    ["not given", null, "—"],
    ["an average", 0.5, "0.5"],
    ["a whole average", 2, "2.0"],
  ])("writes %s", (_case, average, text) => {
    expect(averageText(average)).toBe(text);
  });
});
