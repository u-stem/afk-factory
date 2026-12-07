import { describe, expect, test } from "bun:test";

import { formatMinutes, formatUsd } from "@/cli/lib/duration";
import {
  formatMinutes as clientFormatMinutes,
  formatUsd as clientFormatUsd,
} from "@/client/lib/duration";

describe("formatMinutes", () => {
  test.each([
    ["negative", -5000],
    ["under a minute", 59_999],
    ["a minute", 60_000],
    ["under an hour", 59 * 60_000 + 59_999],
    ["an hour", 60 * 60_000],
    ["an hour and some minutes", 65 * 60_000],
    ["many hours", 26 * 60 * 60_000],
  ])("writes the time as the screen does (%s)", (_case, ms) => {
    expect(formatMinutes(ms)).toBe(clientFormatMinutes(ms));
  });

  test("writes hours and minutes", () => {
    expect(formatMinutes(65 * 60_000)).toBe("1 時間 5 分");
  });
});

describe("formatUsd", () => {
  test.each([0, 1.234, 12, 0.005])(
    "writes the amount as the screen does (%d)",
    (amount) => {
      expect(formatUsd(amount)).toBe(clientFormatUsd(amount));
    },
  );
});
