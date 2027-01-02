import { describe, expect, test } from "bun:test";

import { isOverUsageThreshold } from "@/client/features/factory/lib/usage";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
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

function clientSays(
  key: string,
  utilization: number,
  resetsAt: Date,
  agentModel: FactorySettings["agentModel"] = null,
) {
  return isOverUsageThreshold(
    {
      settings: { ...settings, agentModel },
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

  // アシスタントは基本のモデルで動くので、もう一方の CLI の枠は使わない。
  test.each([
    ["five_hour", "opus", true],
    ["codex_five_hour", "opus", false],
    ["five_hour", "gpt-6-luna", false],
    ["codex_five_hour", "gpt-6-luna", true],
  ] as const)(
    "looks only at the windows of the CLI of the base model (%s, %s)",
    (key, agentModel, expected) => {
      expect(clientSays(key, 1, LATER, agentModel)).toBe(expected);
    },
  );

  test("is false before the factory is read", () => {
    expect(isOverUsageThreshold(null, NOW)).toBe(false);
  });

  test("is false before any usage is known", () => {
    expect(isOverUsageThreshold({ settings, usage: null }, NOW)).toBe(false);
  });
});
