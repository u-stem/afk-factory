import { describe, expect, test } from "bun:test";

import {
  DEFAULT_FACTORY_SETTINGS,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";

describe("DEFAULT_FACTORY_SETTINGS", () => {
  test("starts with auto run off and the Mac kept awake", () => {
    expect(DEFAULT_FACTORY_SETTINGS).toEqual({
      autoRun: false,
      keepAwake: true,
      timeLimitMinutes: 60,
      budgetUsd: 10,
      readOnlyTimeLimitMinutes: 10,
      readOnlyBudgetUsd: 2,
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
    ["lowest read-only time limit", { readOnlyTimeLimitMinutes: 2 }],
    ["highest read-only time limit", { readOnlyTimeLimitMinutes: 60 }],
    ["lowest read-only budget", { readOnlyBudgetUsd: 0.5 }],
    ["highest read-only budget", { readOnlyBudgetUsd: 20 }],
    ["fractional read-only budget", { readOnlyBudgetUsd: 1.25 }],
    ["lowest threshold", { usageThresholdPercent: 10 }],
    ["highest threshold", { usageThresholdPercent: 100 }],
    ["lowest review backlog", { reviewBacklogLimit: 1 }],
    ["highest review backlog", { reviewBacklogLimit: 20 }],
    ["auto run on", { autoRun: true }],
    ["auto run off", { autoRun: false }],
    ["keep awake on", { keepAwake: true }],
    ["keep awake off", { keepAwake: false }],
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
    [
      "timeLimitMinutes",
      "below the range",
      { timeLimitMinutes: 4 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "timeLimitMinutes",
      "above the range",
      { timeLimitMinutes: 481 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "timeLimitMinutes",
      "not an integer",
      { timeLimitMinutes: 1.5 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "timeLimitMinutes",
      "inside the range but not an integer",
      { timeLimitMinutes: 60.5 },
      { min: 5, max: 480, integer: true },
    ],
    [
      "budgetUsd",
      "below the range",
      { budgetUsd: 0.4 },
      { min: 0.5, max: 100, integer: false },
    ],
    [
      "budgetUsd",
      "above the range",
      { budgetUsd: 100.1 },
      { min: 0.5, max: 100, integer: false },
    ],
    [
      "readOnlyTimeLimitMinutes",
      "below the range",
      { readOnlyTimeLimitMinutes: 1 },
      { min: 2, max: 60, integer: true },
    ],
    [
      "readOnlyTimeLimitMinutes",
      "above the range",
      { readOnlyTimeLimitMinutes: 61 },
      { min: 2, max: 60, integer: true },
    ],
    [
      "readOnlyTimeLimitMinutes",
      "not an integer",
      { readOnlyTimeLimitMinutes: 10.5 },
      { min: 2, max: 60, integer: true },
    ],
    [
      "readOnlyBudgetUsd",
      "below the range",
      { readOnlyBudgetUsd: 0.4 },
      { min: 0.5, max: 20, integer: false },
    ],
    [
      "readOnlyBudgetUsd",
      "above the range",
      { readOnlyBudgetUsd: 20.1 },
      { min: 0.5, max: 20, integer: false },
    ],
    [
      "usageThresholdPercent",
      "below the range",
      { usageThresholdPercent: 9 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "usageThresholdPercent",
      "above the range",
      { usageThresholdPercent: 101 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "usageThresholdPercent",
      "not an integer",
      { usageThresholdPercent: 50.5 },
      { min: 10, max: 100, integer: true },
    ],
    [
      "reviewBacklogLimit",
      "below the range",
      { reviewBacklogLimit: 0 },
      { min: 1, max: 20, integer: true },
    ],
    [
      "reviewBacklogLimit",
      "above the range",
      { reviewBacklogLimit: 21 },
      { min: 1, max: 20, integer: true },
    ],
    [
      "reviewBacklogLimit",
      "not an integer",
      { reviewBacklogLimit: 2.5 },
      { min: 1, max: 20, integer: true },
    ],
  ])("rejects %s (%s) as out of range", (field, _case, input, range) => {
    expect(validateFactorySettingsChanges(input)).toEqual({
      ok: false,
      errors: [{ field, code: "out_of_range", ...range }],
    });
  });

  test.each([
    ["timeLimitMinutes", "a string", { timeLimitMinutes: "x" }],
    ["timeLimitMinutes", "NaN", { timeLimitMinutes: Number.NaN }],
    [
      "timeLimitMinutes",
      "Infinity",
      { timeLimitMinutes: Number.POSITIVE_INFINITY },
    ],
    ["timeLimitMinutes", "null", { timeLimitMinutes: null }],
    ["budgetUsd", "a string", { budgetUsd: "5" }],
    ["budgetUsd", "a boolean", { budgetUsd: true }],
    ["readOnlyTimeLimitMinutes", "a string", { readOnlyTimeLimitMinutes: "5" }],
    ["readOnlyBudgetUsd", "NaN", { readOnlyBudgetUsd: Number.NaN }],
    ["autoRun", "a string", { autoRun: "yes" }],
    ["keepAwake", "a string", { keepAwake: "yes" }],
    ["keepAwake", "a number", { keepAwake: 1 }],
  ])("rejects %s (%s) as an invalid value", (field, _case, input) => {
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
        {
          field: "timeLimitMinutes",
          code: "out_of_range",
          min: 5,
          max: 480,
          integer: true,
        },
        {
          field: "budgetUsd",
          code: "out_of_range",
          min: 0.5,
          max: 100,
          integer: false,
        },
      ],
    });
  });
});
