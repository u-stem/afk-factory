import { describe, expect, test } from "bun:test";

import {
  DEFAULT_LIMIT_SETTINGS,
  limitOverridesOf,
  restoreLimits,
} from "@/server/domain/limit-overrides";

describe("the saved form of the limits", () => {
  test("is null when every limit is the default", () => {
    expect(limitOverridesOf(DEFAULT_LIMIT_SETTINGS)).toBeNull();
  });

  test("holds only the limits that differ", () => {
    expect(
      limitOverridesOf({
        ...DEFAULT_LIMIT_SETTINGS,
        mockupTimeMinutes: 3,
        findingFixLimit: 5,
      }),
    ).toEqual({ mockupTimeMinutes: 3, findingFixLimit: 5 });
  });

  test("is laid over the defaults", () => {
    expect(restoreLimits({ mockupTimeMinutes: 3, rereviewLimit: 1 })).toEqual({
      ...DEFAULT_LIMIT_SETTINGS,
      mockupTimeMinutes: 3,
      rereviewLimit: 1,
    });
  });

  test("keeps a saved value outside the range of today", () => {
    expect(restoreLimits({ mockupTimeMinutes: 900 }).mockupTimeMinutes).toBe(
      900,
    );
  });

  test.each([
    ["null", null],
    ["a text", "x"],
    ["an unknown key", { oldBudgetUsd: 3 }],
    ["zero", { designBudgetUsd: 0 }],
    ["a text value", { designBudgetUsd: "8" }],
    ["a count of zero", { issueOpenItemLimit: 0 }],
    ["infinity", { designBudgetUsd: Number.POSITIVE_INFINITY }],
  ])("falls back to the default for %s", (_name, stored) => {
    expect(restoreLimits(stored)).toEqual(DEFAULT_LIMIT_SETTINGS);
  });
});
