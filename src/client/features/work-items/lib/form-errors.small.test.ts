import { describe, expect, test } from "bun:test";

import type { ApiFieldError } from "@/client/features/work-items/api/work-items-api";
import {
  describeFieldError,
  firstErrorField,
  type FormErrors,
  saveFailureErrors,
  saveFailureMessage,
  toFormErrors,
} from "@/client/features/work-items/lib/form-errors";
import { NO_ERRORS } from "@/client/lib/form-errors";

describe("describeFieldError", () => {
  test.each<[string, ApiFieldError, string]>([
    ["required", { field: "title", code: "required" }, "入力してください。"],
    [
      "too_long",
      { field: "title", code: "too_long", max: 200 },
      "200文字以内で入力してください。",
    ],
    [
      "invalid_value",
      { field: "kind", code: "invalid_value" },
      "選択肢から選んでください。",
    ],
    [
      "deleted product",
      { field: "productId", code: "invalid_value" },
      "選んだプロダクトは削除されました。選び直してください。",
    ],
    [
      "repository not in the product",
      { field: "repository", code: "invalid_value" },
      "このリポジトリは選べません。選び直してください。",
    ],
    [
      "locked",
      { field: "repository", code: "locked" },
      "進行中、一時停止、確認待ちの間は変えられません。",
    ],
    [
      "out_of_range",
      { field: "title", code: "out_of_range", min: 1, max: 2, integer: true },
      "入力の形式が正しくありません。",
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
    const errors = toFormErrors([{ field: "title", code: "required" }]);
    expect(errors.fields).toEqual({ title: "入力してください。" });
  });

  test.each<[string, ApiFieldError]>([
    ["empty field", { field: "", code: "invalid_type" }],
    ["unknown field", { field: "extra", code: "invalid_type" }],
  ])(
    "puts an error without a place near the save button (%s)",
    (_case, error) => {
      expect(toFormErrors([error]).form).toBe(describeFieldError(error));
    },
  );

  test("keeps the first error for the same place", () => {
    const errors = toFormErrors([
      { field: "title", code: "required" },
      { field: "title", code: "too_long", max: 200 },
    ]);
    expect(errors.fields.title).toBe("入力してください。");
  });

  test("has no error for an empty list", () => {
    expect(toFormErrors([])).toEqual(NO_ERRORS);
  });
});

describe("firstErrorField", () => {
  function errorsWith(overrides: Partial<FormErrors>): FormErrors {
    return { ...NO_ERRORS, ...overrides };
  }

  test("picks the field highest on the screen", () => {
    const errors = errorsWith({ fields: { description: "x", kind: "x" } });
    expect(firstErrorField(errors)).toBe("kind");
  });

  test("has no field for an error near the save button", () => {
    expect(firstErrorField(errorsWith({ form: "x" }))).toBeUndefined();
  });

  test("puts the product between the kind and the description", () => {
    const errors = toFormErrors([
      { field: "description", code: "too_long", max: 10000 },
      { field: "productId", code: "invalid_value" },
    ]);

    expect(firstErrorField(errors)).toBe("productId");
  });

  test("puts the repository between the product and the description", () => {
    const errors = toFormErrors([
      { field: "description", code: "too_long", max: 10000 },
      { field: "repository", code: "invalid_value" },
    ]);

    expect(firstErrorField(errors)).toBe("repository");
  });
});

describe("saveFailureMessage", () => {
  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
    ["not_found", "この項目は見つかりません。"],
  ] as const)("describes the failure (%s)", (reason, expected) => {
    expect(saveFailureMessage(reason)).toBe(expected);
  });
});

describe("saveFailureErrors", () => {
  test("puts the errors of invalid input under their fields", () => {
    const errors = saveFailureErrors({
      reason: "invalid",
      errors: [{ field: "title", code: "required" }],
    });
    expect(errors).toEqual({
      fields: { title: "入力してください。" },
      form: undefined,
    });
  });

  test.each(["network", "server", "not_found"] as const)(
    "puts a failure without a field near the save button (%s)",
    (reason) => {
      expect(saveFailureErrors({ reason })).toEqual({
        fields: {},
        form: saveFailureMessage(reason),
      });
    },
  );
});
