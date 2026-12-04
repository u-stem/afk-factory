import { describe, expect, test } from "bun:test";

import { formatMonthDay, formatResetTime } from "@/client/lib/reset-time";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW = new Date(2026, 11, 4, 8, 30);

describe("formatResetTime", () => {
  test.each([
    ["the same day in the morning", new Date(2026, 11, 4, 9, 5), "9:05"],
    ["the same day in the evening", new Date(2026, 11, 4, 21, 5), "21:05"],
    [
      "just after midnight on the same day",
      new Date(2026, 11, 4, 0, 5),
      "0:05",
    ],
    ["the next day", new Date(2026, 11, 5, 9, 5), "12月5日 9:05"],
    ["the next year", new Date(2027, 0, 5, 9, 5), "1月5日 9:05"],
  ])("writes the time (%s)", (_case, at, expected) => {
    expect(formatResetTime(at, NOW)).toBe(expected);
  });
});

describe("formatMonthDay", () => {
  test.each([
    ["a day in December", new Date(2026, 11, 5, 9, 5), "12月5日"],
    ["a day in January", new Date(2027, 0, 5, 23, 59), "1月5日"],
  ])("writes the month and day only (%s)", (_case, at, expected) => {
    expect(formatMonthDay(at)).toBe(expected);
  });
});
