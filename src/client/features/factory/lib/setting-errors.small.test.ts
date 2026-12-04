import { describe, expect, test } from "bun:test";

import type { SettingsFieldError } from "@/client/features/factory/api/factory-api";
import { settingErrorMessage } from "@/client/features/factory/lib/setting-errors";

describe("settingErrorMessage", () => {
  test.each<[string, SettingsFieldError, string]>([
    [
      "an integer range",
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
      "5 から 480 の整数で入れてください。",
    ],
    [
      "a range of any number",
      {
        field: "budgetUsd",
        code: "out_of_range",
        min: 0.5,
        max: 100,
        integer: false,
      },
      "0.5 から 100 の数で入れてください。",
    ],
    [
      "not a finite number",
      { field: "budgetUsd", code: "invalid_value" },
      "数で入れてください。",
    ],
    [
      "not a number in the body",
      { field: "usageThresholdPercent", code: "invalid_type" },
      "数で入れてください。",
    ],
  ])("builds a sentence from the error (%s)", (_case, error, message) => {
    expect(settingErrorMessage(error)).toBe(message);
  });

  test.each<[string, SettingsFieldError, string]>([
    [
      "an integer range",
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
      "時間は 5 から 480 の整数で入れてください。",
    ],
    [
      "not a number",
      { field: "timeLimitMinutes", code: "invalid_value" },
      "時間は数で入れてください。",
    ],
  ])(
    "starts with the field name when one is given (%s)",
    (_case, error, message) => {
      expect(settingErrorMessage(error, "時間")).toBe(message);
    },
  );
});
