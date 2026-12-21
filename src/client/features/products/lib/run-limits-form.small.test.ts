import { describe, expect, test } from "bun:test";

import {
  followLabel,
  runLimitSentValue,
  runLimitsFailureMessages,
} from "@/client/features/products/lib/run-limits-form";

describe("followLabel", () => {
  test.each([
    ["timeLimitMinutes", 60, "全体に従う（60分）"],
    ["budgetUsd", 10, "全体に従う（$10.00）"],
    ["budgetUsd", 2.5, "全体に従う（$2.50）"],
  ] as const)("adds the factory value of %s in words", (field, value, text) => {
    expect(followLabel(field, value)).toBe(text);
  });
});

describe("runLimitSentValue", () => {
  test.each([
    ["follow", "30", null],
    ["override", " 30 ", 30],
    ["override", "4.5", 4.5],
    ["override", "", ""],
    ["override", "abc", "abc"],
  ] as const)("sends %p with %p as %p", (mode, text, sent) => {
    expect(runLimitSentValue(mode, text)).toBe(sent);
  });
});

describe("runLimitsFailureMessages", () => {
  test("puts each error under its field with the name of the field", () => {
    expect(
      runLimitsFailureMessages({
        ok: false,
        reason: "invalid",
        errors: [
          {
            field: "timeLimitMinutes",
            code: "out_of_range",
            min: 5,
            max: 480,
            integer: true,
          },
          { field: "budgetUsd", code: "invalid_value" },
          { field: "", code: "invalid_type" },
        ],
      }),
    ).toEqual({
      fields: {
        timeLimitMinutes: "時間は 5 から 480 の整数で入れてください。",
        budgetUsd: "金額は数で入れてください。",
      },
      form: "数で入れてください。",
    });
  });

  test("writes the range of a decimal field, and an error of no field without a name", () => {
    expect(
      runLimitsFailureMessages({
        ok: false,
        reason: "invalid",
        errors: [
          {
            field: "budgetUsd",
            code: "out_of_range",
            min: 0.5,
            max: 100,
            integer: false,
          },
          {
            field: "",
            code: "out_of_range",
            min: 5,
            max: 480,
            integer: true,
          },
        ],
      }),
    ).toEqual({
      fields: { budgetUsd: "金額は 0.5 から 100 の数で入れてください。" },
      form: "5 から 480 の整数で入れてください。",
    });
  });

  test("says that the product is gone", () => {
    expect(
      runLimitsFailureMessages({ ok: false, reason: "not_found" }),
    ).toEqual({ fields: {}, form: "このプロダクトは見つかりません。" });
  });

  test.each(["network", "server"] as const)(
    "says that the save failed (%s)",
    (reason) => {
      expect(runLimitsFailureMessages({ ok: false, reason }).form).toBeString();
    },
  );
});
