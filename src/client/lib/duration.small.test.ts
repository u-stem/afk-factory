import { describe, expect, test } from "bun:test";

import { formatMinutes, formatUsd } from "@/client/lib/duration";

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
