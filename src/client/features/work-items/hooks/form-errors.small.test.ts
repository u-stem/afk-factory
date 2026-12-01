import { describe, expect, test } from "bun:test";
import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";
import {
  describeFieldError,
  firstErrorTarget,
  type FormErrors,
  NO_ERRORS,
  toFormErrors,
} from "@/client/features/work-items/hooks/form-errors";

describe("describeFieldError", () => {
  test.each<[string, ApiFieldError, string]>([
    ["required", { field: "title", code: "required" }, "入力してください。"],
    [
      "too_long",
      { field: "title", code: "too_long", max: 200 },
      "200文字以内で入力してください。",
    ],
    [
      "too_few",
      { field: "acceptanceCriteria", code: "too_few", min: 1 },
      "1件以上入力してください。",
    ],
    [
      "too_many",
      { field: "acceptanceCriteria", code: "too_many", max: 20 },
      "20件以内にしてください。",
    ],
    [
      "invalid_value",
      { field: "kind", code: "invalid_value" },
      "選択肢から選んでください。",
    ],
    [
      "invalid_type",
      { field: "", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
  ])("builds a sentence from the code (%s)", (_case, error, message) => {
    expect(describeFieldError(error)).toBe(message);
  });
});

describe("toFormErrors", () => {
  test("puts a field error under its field", () => {
    const errors = toFormErrors([{ field: "title", code: "required" }], []);
    expect(errors.fields).toEqual({ title: "入力してください。" });
  });

  test("puts a count error under the criteria heading", () => {
    const errors = toFormErrors(
      [{ field: "acceptanceCriteria", code: "too_few", min: 1 }],
      [],
    );
    expect(errors.fields).toEqual({
      acceptanceCriteria: "1件以上入力してください。",
    });
  });

  test("maps a row error back to the row on screen", () => {
    const errors = toFormErrors(
      [{ field: "acceptanceCriteria.1", code: "too_long", max: 500 }],
      ["r0", "r3"],
    );
    expect(errors.rows).toEqual({ r3: "500文字以内で入力してください。" });
  });

  test.each<[string, ApiFieldError]>([
    ["empty field", { field: "", code: "invalid_type" }],
    ["unknown field", { field: "extra", code: "invalid_type" }],
    [
      "row that was not sent",
      { field: "acceptanceCriteria.5", code: "required" },
    ],
    [
      "row index that is not a number",
      { field: "acceptanceCriteria.abc", code: "required" },
    ],
  ])(
    "puts an error without a place near the save button (%s)",
    (_case, error) => {
      expect(toFormErrors([error], ["r0"]).form).toBe(
        describeFieldError(error),
      );
    },
  );

  test("keeps the first error for the same place", () => {
    const errors = toFormErrors(
      [
        { field: "title", code: "required" },
        { field: "title", code: "too_long", max: 200 },
      ],
      [],
    );
    expect(errors.fields.title).toBe("入力してください。");
  });

  test("has no error for an empty list", () => {
    expect(toFormErrors([], [])).toEqual(NO_ERRORS);
  });
});

describe("firstErrorTarget", () => {
  const ROW_IDS = ["r0", "r1", "r2"];

  function errorsWith(overrides: Partial<FormErrors>): FormErrors {
    return { ...NO_ERRORS, ...overrides };
  }

  test("picks the field highest on the screen", () => {
    const errors = errorsWith({
      fields: { description: "x", kind: "x" },
      rows: { r0: "x" },
    });
    expect(firstErrorTarget(errors, ROW_IDS)).toEqual({
      kind: "field",
      field: "kind",
    });
  });

  test("picks the count error before the rows", () => {
    const errors = errorsWith({
      fields: { acceptanceCriteria: "x" },
      rows: { r0: "x" },
    });
    expect(firstErrorTarget(errors, ROW_IDS)).toEqual({
      kind: "field",
      field: "acceptanceCriteria",
    });
  });

  test("picks the highest row on the screen", () => {
    const errors = errorsWith({ rows: { r2: "x", r1: "x" } });
    expect(firstErrorTarget(errors, ROW_IDS)).toEqual({
      kind: "row",
      rowId: "r1",
    });
  });

  test("has no target for an error near the save button", () => {
    expect(
      firstErrorTarget(errorsWith({ form: "x" }), ROW_IDS),
    ).toBeUndefined();
  });
});
