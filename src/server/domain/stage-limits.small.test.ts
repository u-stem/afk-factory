import { describe, expect, test } from "bun:test";

import {
  DEFAULT_STAGE_LIMIT_SETTINGS,
  limitStopOfFailure,
  readLimitStop,
  restoreStageLimits,
  STAGE_LIMIT_KEYS,
  STAGE_LIMIT_RULES,
  stageLimitOverrides,
  stageLimitsOf,
} from "@/server/domain/stage-limits";

describe("STAGE_LIMIT_RULES", () => {
  test("covers every stage limit", () => {
    expect(STAGE_LIMIT_RULES.map((rule) => rule.field)).toEqual([
      ...STAGE_LIMIT_KEYS,
    ]);
  });

  test("allows every default", () => {
    expect(
      STAGE_LIMIT_RULES.filter(({ field, min, max }) => {
        const value = DEFAULT_STAGE_LIMIT_SETTINGS[field];
        return value < min || value > max;
      }),
    ).toEqual([]);
  });
});

describe("stageLimitsOf", () => {
  test("gives the limits in dollars and milliseconds", () => {
    expect(stageLimitsOf(DEFAULT_STAGE_LIMIT_SETTINGS)).toEqual({
      requirements: { capUsd: 2, capMs: 600_000 },
      design: { capUsd: 5, capMs: 900_000 },
      refutation: { capUsd: 2, capMs: 600_000 },
      refutationAnswer: { capUsd: 1, capMs: 300_000 },
      mockup: { capUsd: 2, capMs: 600_000 },
      prePrReview: { capUsd: 2, capMs: 600_000 },
      prePrReviewTotal: { capUsd: 7.5, capMs: 1_200_000 },
      prePrFix: { capUsd: 4, capMs: 900_000 },
      claimCheck: { capUsd: 0.5, capMs: 180_000 },
    });
  });

  test("raises the total of the review to the limit of one reader", () => {
    expect(
      stageLimitsOf({
        ...DEFAULT_STAGE_LIMIT_SETTINGS,
        prePrReviewBudgetUsd: 8,
        prePrReviewTotalTimeMinutes: 5,
      }).prePrReviewTotal,
    ).toEqual({ capUsd: 8, capMs: 600_000 });
  });
});

describe("the saved form of the stage limits", () => {
  test("is null when every limit is the default", () => {
    expect(stageLimitOverrides(DEFAULT_STAGE_LIMIT_SETTINGS)).toBeNull();
  });

  test("holds only the limits that differ", () => {
    expect(
      stageLimitOverrides({
        ...DEFAULT_STAGE_LIMIT_SETTINGS,
        mockupTimeMinutes: 3,
      }),
    ).toEqual({ mockupTimeMinutes: 3 });
  });

  test("is laid over the defaults", () => {
    expect(restoreStageLimits({ mockupTimeMinutes: 3 })).toEqual({
      ...DEFAULT_STAGE_LIMIT_SETTINGS,
      mockupTimeMinutes: 3,
    });
  });

  test("keeps a saved value outside the range of today", () => {
    expect(
      restoreStageLimits({ mockupTimeMinutes: 900 }).mockupTimeMinutes,
    ).toBe(900);
  });

  test.each([
    ["null", null],
    ["a text", "x"],
    ["an unknown key", { oldBudgetUsd: 3 }],
    ["zero", { designBudgetUsd: 0 }],
    ["a text value", { designBudgetUsd: "8" }],
    ["infinity", { designBudgetUsd: Number.POSITIVE_INFINITY }],
  ])("falls back to the default for %s", (_name, stored) => {
    expect(restoreStageLimits(stored)).toEqual(DEFAULT_STAGE_LIMIT_SETTINGS);
  });
});

describe("limitStopOfFailure", () => {
  test.each([
    ["designing", "budget_exceeded", "stage", ["design", "budget"]],
    ["defining_requirements", "time_exceeded", "run", ["requirements", "time"]],
  ] as const)(
    "tells the document and the limit (%s, %s)",
    (phase, failureKind, owner, [stage, limit]) => {
      expect(limitStopOfFailure({ phase, failureKind }, owner)).toEqual({
        stage,
        limit,
        owner,
      });
    },
  );

  test.each([
    ["a phase that writes no document", "implementing", "budget_exceeded"],
    ["a failure that is not of a limit", "designing", "no_design"],
  ] as const)("is null for %s", (_name, phase, failureKind) => {
    expect(limitStopOfFailure({ phase, failureKind }, "run")).toBeNull();
  });
});

describe("readLimitStop", () => {
  const STOP = { stage: "design", limit: "time", owner: "run" } as const;

  test("reads back a stop", () => {
    expect(readLimitStop(STOP)).toEqual(STOP);
  });

  test.each([
    ["null", null],
    ["a text", "design"],
    ["an unknown stage", { ...STOP, stage: "mockup" }],
    ["an unknown limit", { ...STOP, limit: "count" }],
    ["a missing owner", { stage: "design", limit: "time" }],
  ])("reads %s as null", (_name, value) => {
    expect(readLimitStop(value)).toBeNull();
  });
});
