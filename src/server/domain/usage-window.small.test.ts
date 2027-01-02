import { describe, expect, test } from "bun:test";

import {
  blockingUsageWindow,
  mergeUsageWindows,
  type UsageWindow,
  usageWindowKind,
  usedUpCodexEndsMs,
} from "@/server/domain/usage-window";

const NOW = new Date("2026-12-04T09:00:00.000Z");
const LATER = new Date("2026-12-04T12:00:00.000Z");
const MUCH_LATER = new Date("2026-12-09T12:00:00.000Z");
const EARLIER = new Date("2026-12-04T08:00:00.000Z");
const THRESHOLDS = {
  usageThresholdPercent: 80,
  weeklyUsageThresholdPercent: 90,
};

function window(
  key: string,
  utilization: number,
  resetsAt: Date = LATER,
): UsageWindow {
  return { key, utilization, resetsAt };
}

describe("usedUpCodexEndsMs", () => {
  test("tells when the used up windows of codex come back", () => {
    expect(
      usedUpCodexEndsMs([
        window("five_hour", 1),
        window("codex_five_hour", 0.99),
        window("codex_seven_day", 1, MUCH_LATER),
        window("codex_15_minutes", 1),
      ]),
    ).toEqual([MUCH_LATER.getTime(), LATER.getTime()]);
  });
});

describe("usageWindowKind", () => {
  test.each(["five_hour", "codex_five_hour"])(
    "treats the window of five hours as its own kind (%s)",
    (key) => {
      expect(usageWindowKind(key)).toBe("five_hour");
    },
  );

  test.each([
    "seven_day",
    "seven_day_opus",
    "codex_seven_day",
    "codex_15_minutes",
    "something_new",
  ])("treats every other window as the weekly kind (%s)", (key) => {
    expect(usageWindowKind(key)).toBe("weekly");
  });
});

describe("blockingUsageWindow", () => {
  test("returns nothing without windows", () => {
    expect(blockingUsageWindow([], THRESHOLDS, NOW)).toBeUndefined();
  });

  test("returns nothing while every window is below its threshold", () => {
    expect(
      blockingUsageWindow(
        [window("five_hour", 0.79), window("seven_day", 0.89)],
        THRESHOLDS,
        NOW,
      ),
    ).toBeUndefined();
  });

  test("compares the five hour window with the five hour threshold", () => {
    const blocking = window("five_hour", 0.8);

    expect(blockingUsageWindow([blocking], THRESHOLDS, NOW)).toBe(blocking);
  });

  test("compares a weekly window with the weekly threshold", () => {
    const blocking = window("seven_day", 0.9, MUCH_LATER);

    expect(blockingUsageWindow([blocking], THRESHOLDS, NOW)).toBe(blocking);
  });

  test("does not hold a weekly window to the five hour threshold", () => {
    expect(
      blockingUsageWindow([window("seven_day", 0.85)], THRESHOLDS, NOW),
    ).toBeUndefined();
  });

  test("compares a window of an unknown name with the weekly threshold", () => {
    const blocking = window("seven_day_opus", 0.95);

    expect(blockingUsageWindow([blocking], THRESHOLDS, NOW)).toBe(blocking);
  });

  test("compares ratios, so a value that equals its percent blocks", () => {
    // 0.57 * 100 は 57 を下回る。百分率に直して比べると、止めそこなう。
    const blocking = window("five_hour", 0.57);

    expect(
      blockingUsageWindow(
        [blocking],
        { ...THRESHOLDS, usageThresholdPercent: 57 },
        NOW,
      ),
    ).toBe(blocking);
  });

  test.each([
    ["before now", EARLIER],
    ["exactly now", NOW],
  ])("ignores a window that resets %s", (_case, resetsAt) => {
    expect(
      blockingUsageWindow([window("five_hour", 1, resetsAt)], THRESHOLDS, NOW),
    ).toBeUndefined();
  });

  test("returns the blocking window that resets last", () => {
    const weekly = window("seven_day", 0.95, MUCH_LATER);

    expect(
      blockingUsageWindow(
        [window("five_hour", 0.9, LATER), weekly],
        THRESHOLDS,
        NOW,
      ),
    ).toBe(weekly);
  });

  test("returns the first of windows that reset at the same time", () => {
    const first = window("five_hour", 0.9);

    expect(
      blockingUsageWindow([first, window("seven_day", 0.95)], THRESHOLDS, NOW),
    ).toBe(first);
  });
});

describe("mergeUsageWindows", () => {
  test("keeps a known window that the new event does not carry", () => {
    const five = window("five_hour", 0.85);
    const weekly = window("seven_day", 0.2, MUCH_LATER);

    expect(mergeUsageWindows([five], [weekly], NOW)).toEqual([five, weekly]);
  });

  test("lets the 5-hour guard still fire after an event with only the weekly window", () => {
    const merged = mergeUsageWindows(
      [window("five_hour", 0.85)],
      [window("seven_day", 0.2, MUCH_LATER)],
      NOW,
    );

    expect(blockingUsageWindow(merged, THRESHOLDS, NOW)?.key).toBe("five_hour");
  });

  test.each([
    ["before now", EARLIER],
    ["exactly now", NOW],
  ])("drops a carried-over window that resets %s", (_case, resetsAt) => {
    const weekly = window("seven_day", 0.2, MUCH_LATER);

    expect(
      mergeUsageWindows([window("five_hour", 0.85, resetsAt)], [weekly], NOW),
    ).toEqual([weekly]);
  });

  test("replaces a window that arrives again", () => {
    const again = window("five_hour", 0.1, MUCH_LATER);

    expect(
      mergeUsageWindows([window("five_hour", 0.85)], [again], NOW),
    ).toEqual([again]);
  });

  test("keeps the order of the known windows and appends new ones", () => {
    const merged = mergeUsageWindows(
      [window("five_hour", 0.5), window("seven_day", 0.5, MUCH_LATER)],
      [window("overage", 0.1), window("seven_day", 0.6, MUCH_LATER)],
      NOW,
    );

    expect(merged.map((item) => item.key)).toEqual([
      "five_hour",
      "seven_day",
      "overage",
    ]);
  });

  test("keeps a window that arrives already reset, as the gate judges it", () => {
    const arrived = window("five_hour", 0.9, EARLIER);

    expect(mergeUsageWindows([], [arrived], NOW)).toEqual([arrived]);
  });
});
