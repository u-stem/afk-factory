import { describe, expect, test } from "bun:test";

import {
  DEFAULT_FACTORY_SETTINGS,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";

describe("DEFAULT_FACTORY_SETTINGS", () => {
  test("starts with auto run off", () => {
    expect(DEFAULT_FACTORY_SETTINGS).toEqual({
      autoRun: false,
      timeLimitMinutes: 60,
      budgetUsd: 10,
      usageThresholdPercent: 80,
      reviewBacklogLimit: 3,
    });
  });
});

describe("validateFactorySettingsChanges", () => {
  test.each([
    ["time limit", { timeLimitMinutes: 30 }],
    ["lowest time limit", { timeLimitMinutes: 5 }],
    ["highest time limit", { timeLimitMinutes: 480 }],
    ["lowest budget", { budgetUsd: 0.5 }],
    ["highest budget", { budgetUsd: 100 }],
    ["fractional budget", { budgetUsd: 12.25 }],
    ["lowest threshold", { usageThresholdPercent: 10 }],
    ["highest threshold", { usageThresholdPercent: 100 }],
    ["lowest review backlog", { reviewBacklogLimit: 1 }],
    ["highest review backlog", { reviewBacklogLimit: 20 }],
    ["auto run on", { autoRun: true }],
    ["auto run off", { autoRun: false }],
  ])("accepts the value (%s)", (_case, input) => {
    expect(validateFactorySettingsChanges(input)).toEqual({
      ok: true,
      value: input,
    });
  });

  test("accepts an empty input as no changes", () => {
    expect(validateFactorySettingsChanges({})).toEqual({ ok: true, value: {} });
  });

  test("leaves out the fields that are undefined", () => {
    expect(
      validateFactorySettingsChanges({
        autoRun: undefined,
        timeLimitMinutes: 30,
      }),
    ).toEqual({ ok: true, value: { timeLimitMinutes: 30 } });
  });

  test.each([
    ["timeLimitMinutes", "below the range", { timeLimitMinutes: 4 }],
    ["timeLimitMinutes", "above the range", { timeLimitMinutes: 481 }],
    ["timeLimitMinutes", "not an integer", { timeLimitMinutes: 1.5 }],
    ["timeLimitMinutes", "a string", { timeLimitMinutes: "x" }],
    ["timeLimitMinutes", "NaN", { timeLimitMinutes: Number.NaN }],
    ["budgetUsd", "below the range", { budgetUsd: 0.4 }],
    ["budgetUsd", "above the range", { budgetUsd: 100.1 }],
    ["budgetUsd", "a string", { budgetUsd: "5" }],
    ["usageThresholdPercent", "below the range", { usageThresholdPercent: 9 }],
    [
      "usageThresholdPercent",
      "above the range",
      { usageThresholdPercent: 101 },
    ],
    [
      "usageThresholdPercent",
      "not an integer",
      { usageThresholdPercent: 50.5 },
    ],
    ["reviewBacklogLimit", "below the range", { reviewBacklogLimit: 0 }],
    ["reviewBacklogLimit", "above the range", { reviewBacklogLimit: 21 }],
    ["reviewBacklogLimit", "not an integer", { reviewBacklogLimit: 2.5 }],
    ["autoRun", "a string", { autoRun: "yes" }],
  ])("rejects %s (%s)", (field, _case, input) => {
    expect(validateFactorySettingsChanges(input)).toEqual({
      ok: false,
      errors: [{ field, code: "invalid_value" }],
    });
  });

  test("reports every invalid field", () => {
    expect(
      validateFactorySettingsChanges({ timeLimitMinutes: 1, budgetUsd: 0 }),
    ).toEqual({
      ok: false,
      errors: [
        { field: "timeLimitMinutes", code: "invalid_value" },
        { field: "budgetUsd", code: "invalid_value" },
      ],
    });
  });
});
