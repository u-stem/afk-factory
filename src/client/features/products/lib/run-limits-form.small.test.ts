import { describe, expect, test } from "bun:test";

import {
  firstUnsavedRunLimit,
  followLoadedRunLimits,
  followsLoadedRunLimits,
  runLimitFactoryNote,
  runLimitPlaceholder,
  type RunLimitsDraft,
  runLimitsDraftOf,
  runLimitSentValue,
  runLimitsFailureMessages,
  runLimitValuesOf,
  settleSavedRunLimits,
} from "@/client/features/products/lib/run-limits-form";
import { connectionFailureMessage } from "@/client/lib/form-errors";

describe("runLimitPlaceholder", () => {
  test.each([
    ["timeLimitMinutes", 60, "60"],
    ["budgetUsd", 10, "10.00"],
    ["budgetUsd", 2.5, "2.50"],
  ] as const)(
    "shows the factory value of %s without the unit",
    (field, value, text) => {
      expect(runLimitPlaceholder(field, value)).toBe(text);
    },
  );
});

describe("runLimitFactoryNote", () => {
  const factory = { timeLimitMinutes: 60, budgetUsd: 10 };

  test.each([
    ["30", "", "全体の設定は60分です。"],
    ["", "2", "全体の設定は $10.00 です。"],
    ["30", "abc", "全体の設定は60分と $10.00 です。"],
  ])(
    "names the factory values that %p and %p replace",
    (timeLimitMinutes, budgetUsd, note) => {
      expect(
        runLimitFactoryNote({ timeLimitMinutes, budgetUsd }, factory),
      ).toBe(note);
    },
  );

  test("says nothing while the empty fields show the factory values", () => {
    expect(
      runLimitFactoryNote({ timeLimitMinutes: "", budgetUsd: "  " }, factory),
    ).toBeUndefined();
  });
});

describe("runLimitsDraftOf", () => {
  test("leaves the field empty for null and shows the value otherwise", () => {
    expect(
      runLimitsDraftOf({ timeLimitMinutes: null, budgetUsd: 2.5 }).fields,
    ).toEqual({ timeLimitMinutes: "", budgetUsd: "2.5" });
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

describe("firstUnsavedRunLimit", () => {
  const draft = runLimitsDraftOf({ timeLimitMinutes: 30, budgetUsd: null });

  test("returns nothing while the fields show the loaded values", () => {
    expect(firstUnsavedRunLimit(draft)).toBeUndefined();
  });

  test("returns nothing when a field writes the same value in another way", () => {
    expect(
      firstUnsavedRunLimit({
        ...draft,
        fields: { timeLimitMinutes: "30.0", budgetUsd: " " },
      }),
    ).toBeUndefined();
  });

  test("returns the field that differs from the loaded value", () => {
    expect(
      firstUnsavedRunLimit({
        ...draft,
        fields: { ...draft.fields, budgetUsd: "5" },
      }),
    ).toBe("budgetUsd");
  });
});

describe("followLoadedRunLimits", () => {
  test("moves the untouched fields to the loaded values", () => {
    const draft = runLimitsDraftOf({ timeLimitMinutes: 30, budgetUsd: null });

    expect(
      followLoadedRunLimits(draft, { timeLimitMinutes: null, budgetUsd: 5 }),
    ).toEqual({
      fields: { timeLimitMinutes: "", budgetUsd: "5" },
      basis: { timeLimitMinutes: null, budgetUsd: 5 },
    });
  });

  test("keeps a touched field and moves the other one", () => {
    const draft: RunLimitsDraft = {
      ...runLimitsDraftOf({ timeLimitMinutes: 30, budgetUsd: null }),
      fields: { timeLimitMinutes: "4", budgetUsd: "" },
    };

    expect(
      followLoadedRunLimits(draft, { timeLimitMinutes: 60, budgetUsd: 5 })
        .fields,
    ).toEqual({ timeLimitMinutes: "4", budgetUsd: "5" });
  });
});

describe("settleSavedRunLimits", () => {
  test("shows the saved values in the fields that were sent", () => {
    const sent: RunLimitsDraft["fields"] = {
      timeLimitMinutes: " 30 ",
      budgetUsd: "  ",
    };

    expect(
      settleSavedRunLimits(
        { fields: sent, basis: { timeLimitMinutes: 30, budgetUsd: null } },
        sent,
      ),
    ).toEqual({
      fields: { timeLimitMinutes: "30", budgetUsd: "" },
      basis: { timeLimitMinutes: 30, budgetUsd: null },
    });
  });

  test("keeps a field touched while saving", () => {
    const sent: RunLimitsDraft["fields"] = {
      timeLimitMinutes: "30.0",
      budgetUsd: "5",
    };

    expect(
      settleSavedRunLimits(
        {
          fields: { ...sent, timeLimitMinutes: "3" },
          basis: { timeLimitMinutes: 30, budgetUsd: 5 },
        },
        sent,
      ).fields,
    ).toEqual({ timeLimitMinutes: "3", budgetUsd: "5" });
  });
});

describe("runLimitSentValue", () => {
  test.each([
    ["", null],
    ["  ", null],
    [" 30 ", 30],
    ["4.5", 4.5],
    ["abc", "abc"],
  ] as const)("sends %p as %p", (text, sent) => {
    expect(runLimitSentValue(text)).toBe(sent);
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

describe("runLimitValuesOf", () => {
  const LOADED = {
    timeLimitMinutes: null,
    budgetUsd: 4,
    factory: { timeLimitMinutes: 60, budgetUsd: 10 },
  };

  test("uses the values of the factory for empty fields", () => {
    expect(
      runLimitValuesOf({ timeLimitMinutes: "", budgetUsd: " " }, LOADED),
    ).toEqual({ timeLimitMinutes: 60, budgetUsd: 10 });
  });

  test("uses the numbers that are typed", () => {
    expect(
      runLimitValuesOf({ timeLimitMinutes: "30", budgetUsd: "2.5" }, LOADED),
    ).toEqual({ timeLimitMinutes: 30, budgetUsd: 2.5 });
  });

  test("uses the saved values while the text is not a number", () => {
    expect(
      runLimitValuesOf({ timeLimitMinutes: "x", budgetUsd: "0" }, LOADED),
    ).toEqual({ timeLimitMinutes: 60, budgetUsd: 4 });
  });
});
