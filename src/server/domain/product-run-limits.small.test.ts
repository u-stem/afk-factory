import { describe, expect, test } from "bun:test";

import {
  resolveRunLimits,
  restoreProductRunLimits,
  validateProductRunLimitsChanges,
} from "@/server/domain/product-run-limits";

const FACTORY = { timeLimitMinutes: 60, budgetUsd: 10 };

describe("resolveRunLimits", () => {
  test("uses the factory values when the product is not known", () => {
    expect(resolveRunLimits(FACTORY, null)).toEqual(FACTORY);
  });

  test("uses the factory values when the product follows them", () => {
    expect(
      resolveRunLimits(FACTORY, { timeLimitMinutes: null, budgetUsd: null }),
    ).toEqual(FACTORY);
  });

  test("takes each override of the product apart from the other", () => {
    expect(
      resolveRunLimits(FACTORY, { timeLimitMinutes: 30, budgetUsd: null }),
    ).toEqual({ timeLimitMinutes: 30, budgetUsd: 10 });
  });

  test("takes both overrides of the product", () => {
    expect(
      resolveRunLimits(FACTORY, { timeLimitMinutes: 120, budgetUsd: 2.5 }),
    ).toEqual({ timeLimitMinutes: 120, budgetUsd: 2.5 });
  });
});

describe("validateProductRunLimitsChanges", () => {
  test("keeps only the sent fields", () => {
    expect(validateProductRunLimitsChanges({ budgetUsd: 4.5 })).toEqual({
      ok: true,
      value: { budgetUsd: 4.5 },
    });
  });

  test("takes null as following the factory", () => {
    expect(
      validateProductRunLimitsChanges({
        timeLimitMinutes: null,
        budgetUsd: null,
      }),
    ).toEqual({ ok: true, value: { timeLimitMinutes: null, budgetUsd: null } });
  });

  test.each([
    ["time", { timeLimitMinutes: 5 }],
    ["time", { timeLimitMinutes: 480 }],
    ["budget", { budgetUsd: 0.5 }],
    ["budget", { budgetUsd: 100 }],
  ])(
    "accepts the edge of the range of the factory setting (%s)",
    (_case, input) => {
      expect(validateProductRunLimitsChanges(input)).toEqual({
        ok: true,
        value: input,
      });
    },
  );

  test("returns every field outside the range of the factory setting", () => {
    expect(
      validateProductRunLimitsChanges({
        timeLimitMinutes: 481,
        budgetUsd: 0.4,
      }),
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

  test("refuses a time that is not a whole number of minutes", () => {
    expect(validateProductRunLimitsChanges({ timeLimitMinutes: 30.5 })).toEqual(
      {
        ok: false,
        errors: [
          {
            field: "timeLimitMinutes",
            code: "out_of_range",
            min: 5,
            max: 480,
            integer: true,
          },
        ],
      },
    );
  });

  test.each([["30"], [true], [Number.NaN], [{}]])(
    "refuses a value that is not a number (%p)",
    (value) => {
      expect(validateProductRunLimitsChanges({ budgetUsd: value })).toEqual({
        ok: false,
        errors: [{ field: "budgetUsd", code: "invalid_value" }],
      });
    },
  );
});

describe("restoreProductRunLimits", () => {
  test("reads the stored values outside the range of today", () => {
    expect(
      restoreProductRunLimits({ timeLimitMinutes: 1000, budgetUsd: null }),
    ).toEqual({ ok: true, value: { timeLimitMinutes: 1000, budgetUsd: null } });
  });

  test("refuses stored values that are not positive", () => {
    expect(
      restoreProductRunLimits({ timeLimitMinutes: 0, budgetUsd: -1 }),
    ).toEqual({
      ok: false,
      errors: [
        { field: "timeLimitMinutes", code: "invalid_value" },
        { field: "budgetUsd", code: "invalid_value" },
      ],
    });
  });
});
