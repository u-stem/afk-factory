import { describe, expect, test } from "bun:test";

import { isOverUsageThreshold } from "@/client/features/factory/lib/usage";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  blockingUsageWindow,
  usageWindowKind,
} from "@/server/domain/usage-window";
import { isFiveHourWindow } from "@/shared/usage-window-label";

const NOW = new Date(2026, 11, 23, 9, 0);
const LATER = new Date(2026, 11, 23, 12, 0);
const EARLIER = new Date(2026, 11, 23, 8, 0);
const THRESHOLDS = {
  usageThresholdPercent: 57,
  weeklyUsageThresholdPercent: 90,
};

const settings = {
  ...DEFAULT_FACTORY_SETTINGS,
  ...THRESHOLDS,
};

function clientSays(key: string, utilization: number, resetsAt: Date) {
  return isOverUsageThreshold(
    {
      settings,
      usage: {
        status: "allowed",
        resetsAt: null,
        limitType: null,
        windows: [{ key, utilization, resetsAt: resetsAt.toISOString() }],
      },
    },
    NOW,
  );
}

describe("isFiveHourWindow", () => {
  test.each([
    "five_hour",
    "seven_day",
    "codex_five_hour",
    "codex_seven_day",
    "codex_15_minutes",
  ])("agrees with the server (%s)", (key) => {
    expect(isFiveHourWindow(key)).toBe(usageWindowKind(key) === "five_hour");
  });
});

describe("isOverUsageThreshold", () => {
  test.each([
    ["five_hour", 0.57, LATER],
    ["five_hour", 0.56, LATER],
    ["seven_day", 0.89, LATER],
    ["seven_day", 0.9, LATER],
    ["seven_day_opus", 0.95, LATER],
    ["five_hour", 0.99, EARLIER],
  ] as const)(
    "agrees with the server (%s at %d)",
    (key, utilization, resetsAt) => {
      const server = blockingUsageWindow(
        [{ key, utilization, resetsAt }],
        THRESHOLDS,
        NOW,
      );

      expect(clientSays(key, utilization, resetsAt)).toBe(server !== undefined);
    },
  );

  // アシスタントは claude で動くので、codex の枠を使わない。
  test("does not look at the windows of codex", () => {
    expect(clientSays("codex_five_hour", 1, LATER)).toBe(false);
  });

  test("is false before the factory is read", () => {
    expect(isOverUsageThreshold(null, NOW)).toBe(false);
  });

  test("is false before any usage is known", () => {
    expect(isOverUsageThreshold({ settings, usage: null }, NOW)).toBe(false);
  });
});
