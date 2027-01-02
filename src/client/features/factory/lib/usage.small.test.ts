import { describe, expect, test } from "bun:test";

import type { Factory } from "@/client/features/factory/api/factory-api";
import { usageLines } from "@/client/features/factory/lib/usage";

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW = new Date(2026, 11, 4, 8, 30);
const LATER_TODAY = new Date(2026, 11, 4, 9, 0).toISOString();
const TOMORROW = new Date(2026, 11, 5, 9, 0).toISOString();
const EARLIER_TODAY = new Date(2026, 11, 4, 8, 0).toISOString();
const NOT_RECEIVED = ["今の使用率はまだ受け取っていません。"];

type Windows = NonNullable<Factory["usage"]>["windows"];

function usage(windows: Windows): Factory["usage"] {
  return { status: "allowed", resetsAt: null, limitType: null, windows };
}

function window(key: string, utilization: number, resetsAt: string) {
  return { key, utilization, resetsAt };
}

describe("usageLines", () => {
  test.each<[string, "five_hour" | "weekly", Factory["usage"], string[]]>([
    ["nothing received yet", "five_hour", null, NOT_RECEIVED],
    ["an event without windows", "weekly", usage([]), NOT_RECEIVED],
    [
      "a reset later today",
      "five_hour",
      usage([window("five_hour", 0.34, LATER_TODAY)]),
      ["5時間の枠: 34%（9:00 に戻ります）"],
    ],
    [
      "a reset on another day",
      "weekly",
      usage([window("seven_day", 0.66, TOMORROW)]),
      ["週の枠: 66%（12月5日 9:00 に戻ります）"],
    ],
    [
      "the windows of codex too",
      "five_hour",
      usage([
        window("five_hour", 0.34, LATER_TODAY),
        window("codex_five_hour", 0.01, LATER_TODAY),
        window("codex_seven_day", 0.5, LATER_TODAY),
      ]),
      [
        "5時間の枠: 34%（9:00 に戻ります）",
        "Codex の5時間の枠: 1%（9:00 に戻ります）",
      ],
    ],
    [
      "every window already reset",
      "weekly",
      usage([
        window("five_hour", 0.34, EARLIER_TODAY),
        window("seven_day", 0.9, EARLIER_TODAY),
      ]),
      NOT_RECEIVED,
    ],
    [
      "a reset exactly now",
      "five_hour",
      usage([window("five_hour", 0.34, NOW.toISOString())]),
      NOT_RECEIVED,
    ],
  ])("tells the last usage (%s)", (_case, limit, value, expected) => {
    expect(usageLines(value, NOW, limit)).toEqual(expected);
  });

  test("tells only the window of five hours for its own limit", () => {
    expect(
      usageLines(
        usage([
          window("seven_day", 0.04, TOMORROW),
          window("five_hour", 0.34, LATER_TODAY),
        ]),
        NOW,
        "five_hour",
      ),
    ).toEqual(["5時間の枠: 34%（9:00 に戻ります）"]);
  });

  test("tells every other window for the weekly limit, in the order received", () => {
    expect(
      usageLines(
        usage([
          window("five_hour", 0.34, LATER_TODAY),
          window("seven_day", 0.04, TOMORROW),
          window("seven_day_opus", 0.2, TOMORROW),
          window("overage", 0.1, TOMORROW),
        ]),
        NOW,
        "weekly",
      ),
    ).toEqual([
      "週の枠: 4%（12月5日 9:00 に戻ります）",
      "週の枠（opus）: 20%（12月5日 9:00 に戻ります）",
      "overage: 10%（12月5日 9:00 に戻ります）",
    ]);
  });

  test("leaves out only the windows that already reset", () => {
    expect(
      usageLines(
        usage([
          window("seven_day_opus", 0.9, EARLIER_TODAY),
          window("seven_day", 0.04, TOMORROW),
        ]),
        NOW,
        "weekly",
      ),
    ).toEqual(["週の枠: 4%（12月5日 9:00 に戻ります）"]);
  });

  test.each([
    ["a fraction below a whole percent", 0.795, "79%"],
    ["a value that floats below its percent", 0.29, "29%"],
    ["zero", 0, "0%"],
    ["the whole window", 1, "100%"],
  ])(
    "rounds the percent down so it never shows the threshold early (%s)",
    (_case, utilization, percent) => {
      expect(
        usageLines(
          usage([window("five_hour", utilization, LATER_TODAY)]),
          NOW,
          "five_hour",
        ),
      ).toEqual([`5時間の枠: ${percent}（9:00 に戻ります）`]);
    },
  );
});
