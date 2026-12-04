import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { usageSentence } from "@/client/features/factory/lib/usage";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW = new Date(2026, 11, 4, 8, 30);
const LATER_TODAY = new Date(2026, 11, 4, 9, 0).toISOString();
const TOMORROW = new Date(2026, 11, 5, 9, 0).toISOString();
const EARLIER_TODAY = new Date(2026, 11, 4, 8, 0).toISOString();

function usage(
  fiveHourUtilization: number | null,
  fiveHourResetsAt: string | null,
): Factory["usage"] {
  return {
    status: "allowed",
    resetsAt: null,
    fiveHourUtilization,
    fiveHourResetsAt,
  };
}

describe("usageSentence", () => {
  test.each<[string, Factory["usage"], string]>([
    ["nothing received yet", null, "まだ使用率を受け取っていません。"],
    [
      "no five-hour window received",
      usage(null, null),
      "まだ使用率を受け取っていません。",
    ],
    [
      "a reset later today",
      usage(0.34, LATER_TODAY),
      "最後に見た使用率: 34%（9:00 に戻ります）",
    ],
    [
      "a reset on another day",
      usage(0.34, TOMORROW),
      "最後に見た使用率: 34%（12月5日 9:00 に戻ります）",
    ],
    ["no reset time", usage(0.34, null), "最後に見た使用率: 34%"],
    [
      "a reset already past",
      usage(0.34, EARLIER_TODAY),
      "最後に見た使用率: 34%",
    ],
  ])("tells the last usage (%s)", (_case, value, expected) => {
    expect(usageSentence(value, NOW)).toBe(expected);
  });

  test.each([
    ["a fraction below a whole percent", 0.795, "79%"],
    ["a value that floats below its percent", 0.29, "29%"],
    ["zero", 0, "0%"],
    ["the whole window", 1, "100%"],
  ])(
    "rounds the percent down so it never shows the threshold early (%s)",
    (_case, utilization, percent) => {
      expect(usageSentence(usage(utilization, null), NOW)).toBe(
        `最後に見た使用率: ${percent}`,
      );
    },
  );
});
