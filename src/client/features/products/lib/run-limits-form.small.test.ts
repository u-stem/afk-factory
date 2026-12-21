import { describe, expect, test } from "bun:test";

import {
  followLabel,
  followLoadedRunLimits,
  followsLoadedRunLimits,
  type RunLimitsDraft,
  runLimitsDraftOf,
  runLimitSentValue,
  runLimitsFailureMessages,
  settleSavedRunLimits,
} from "@/client/features/products/lib/run-limits-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";

describe("followLabel", () => {
  test.each([
    ["timeLimitMinutes", 60, "全体に従う（60分）"],
    ["budgetUsd", 10, "全体に従う（$10.00）"],
    ["budgetUsd", 2.5, "全体に従う（$2.50）"],
  ] as const)("adds the factory value of %s in words", (field, value, text) => {
    expect(followLabel(field, value)).toBe(text);
  });
});

describe("runLimitsDraftOf", () => {
  test("follows for null and overrides with the value otherwise", () => {
    expect(
      runLimitsDraftOf({ timeLimitMinutes: null, budgetUsd: 2.5 }).fields,
    ).toEqual({
      timeLimitMinutes: { mode: "follow", text: "" },
      budgetUsd: { mode: "override", text: "2.5" },
    });
  });
});

describe("followsLoadedRunLimits", () => {
  const draft = runLimitsDraftOf({ timeLimitMinutes: 30, budgetUsd: null });

  test("is true when the loaded values are the basis", () => {
    expect(
      followsLoadedRunLimits(draft, { timeLimitMinutes: 30, budgetUsd: null }),
    ).toBe(true);
  });

  test("is false when a loaded value differs from the basis", () => {
    expect(
      followsLoadedRunLimits(draft, { timeLimitMinutes: 30, budgetUsd: 5 }),
    ).toBe(false);
  });
});

describe("followLoadedRunLimits", () => {
  test("moves the untouched fields to the loaded values", () => {
    const draft = runLimitsDraftOf({ timeLimitMinutes: 30, budgetUsd: null });

    expect(
      followLoadedRunLimits(draft, { timeLimitMinutes: null, budgetUsd: 5 }),
    ).toEqual({
      fields: {
        timeLimitMinutes: { mode: "follow", text: "" },
        budgetUsd: { mode: "override", text: "5" },
      },
      basis: { timeLimitMinutes: null, budgetUsd: 5 },
    });
  });

  test("keeps a touched field and moves the other one", () => {
    const draft: RunLimitsDraft = {
      ...runLimitsDraftOf({ timeLimitMinutes: 30, budgetUsd: null }),
      fields: {
        timeLimitMinutes: { mode: "override", text: "4" },
        budgetUsd: { mode: "follow", text: "" },
      },
    };

    expect(
      followLoadedRunLimits(draft, { timeLimitMinutes: 60, budgetUsd: 5 })
        .fields,
    ).toEqual({
      timeLimitMinutes: { mode: "override", text: "4" },
      budgetUsd: { mode: "override", text: "5" },
    });
  });
});

describe("settleSavedRunLimits", () => {
  test("shows the saved values in the fields that were sent", () => {
    const sent: RunLimitsDraft["fields"] = {
      timeLimitMinutes: { mode: "override", text: " 30 " },
      budgetUsd: { mode: "follow", text: "7" },
    };

    expect(
      settleSavedRunLimits(
        { fields: sent, basis: { timeLimitMinutes: 30, budgetUsd: null } },
        sent,
      ),
    ).toEqual({
      fields: {
        timeLimitMinutes: { mode: "override", text: "30" },
        budgetUsd: { mode: "follow", text: "" },
      },
      basis: { timeLimitMinutes: 30, budgetUsd: null },
    });
  });

  test("keeps a field touched while saving", () => {
    const sent: RunLimitsDraft["fields"] = {
      timeLimitMinutes: { mode: "override", text: "30.0" },
      budgetUsd: { mode: "override", text: "5" },
    };

    expect(
      settleSavedRunLimits(
        {
          fields: {
            ...sent,
            timeLimitMinutes: { mode: "override", text: "3" },
          },
          basis: { timeLimitMinutes: 30, budgetUsd: 5 },
        },
        sent,
      ).fields,
    ).toEqual({
      timeLimitMinutes: { mode: "override", text: "3" },
      budgetUsd: { mode: "override", text: "5" },
    });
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
      expect(runLimitsFailureMessages({ ok: false, reason })).toEqual({
        fields: {},
        form: connectionFailureMessage(reason),
      });
    },
  );
});
