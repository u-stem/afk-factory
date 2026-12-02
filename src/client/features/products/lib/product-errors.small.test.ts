import { describe, expect, test } from "bun:test";

import type { NameFieldError } from "@/client/features/products/api/products-api";
import {
  describeNameError,
  nameSaveFailureErrors,
} from "@/client/features/products/lib/product-errors";

describe("describeNameError", () => {
  test.each<[string, NameFieldError, string]>([
    ["required", { field: "name", code: "required" }, "入力してください。"],
    [
      "too long",
      { field: "name", code: "too_long", max: 100 },
      "100文字以内で入力してください。",
    ],
    [
      "taken",
      { field: "name", code: "name_taken" },
      "同じ名前のプロダクトがあります。",
    ],
    [
      "wrong type",
      { field: "name", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
  ])("describes the error (%s)", (_case, error, message) => {
    const text = describeNameError(error);

    expect(text).toBe(message);
  });
});

describe("nameSaveFailureErrors", () => {
  test("puts a rule error under the name field", () => {
    const errors = nameSaveFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "required" }],
    });

    expect(errors).toEqual({
      fields: { name: "入力してください。" },
      form: undefined,
    });
  });

  test.each([
    ["not_found", "このプロダクトは見つかりません。"],
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)(
    "puts a failure that belongs to no field near the save action (%s)",
    (reason, message) => {
      const errors = nameSaveFailureErrors({ ok: false, reason });

      expect(errors).toEqual({ fields: {}, form: message });
    },
  );
});
