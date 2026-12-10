import { describe, expect, test } from "bun:test";

import type { ApiFieldError } from "@/shared/api-types";
import { describeFieldError } from "@/shared/field-error-text";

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
      "進行中、一時停止、入力待ち、確認待ちの間と、調査の結果が出た後は変えられません。",
    ],
    [
      "locked kind",
      { field: "kind", code: "locked" },
      "初期設定と調査の種別は、あとから変えられません。",
    ],
    [
      "locked title",
      { field: "title", code: "locked" },
      "調査は、結果が出た後（確認待ちと完了）は、タイトルと説明を変えられません。",
    ],
    [
      "locked description",
      { field: "description", code: "locked" },
      "調査は、結果が出た後（確認待ちと完了）は、タイトルと説明を変えられません。",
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
