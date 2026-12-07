import { describe, expect, test } from "bun:test";

import type { FieldErrors, WorkItemKind } from "@/cli/client";
import {
  describeFieldError,
  fieldErrorsFailure,
  parseKind,
} from "@/cli/commands/shared";
import { CliError } from "@/cli/errors";
import { describeFieldError as clientDescribeFieldError } from "@/client/features/work-items/lib/form-errors";

const ERRORS: FieldErrors = [
  { field: "title", code: "required" },
  { field: "title", code: "too_long", max: 200 },
  { field: "productId", code: "invalid_value" },
  { field: "repository", code: "invalid_value" },
  { field: "kind", code: "invalid_value" },
  { field: "productId", code: "locked" },
  { field: "title", code: "out_of_range", min: 1, max: 5, integer: true },
  { field: "title", code: "invalid_type" },
];

// 画面の欄の下に出す文と、同じ文を出す。
describe("describeFieldError", () => {
  test.each(
    ERRORS.map((error) => [`${error.field} ${error.code}`, error] as const),
  )("gives the sentence of the screen (%s)", (_case, error) => {
    expect(describeFieldError(error)).toBe(clientDescribeFieldError(error));
  });
});

describe("fieldErrorsFailure", () => {
  test("names each field in the words of the screen", () => {
    const failure = fieldErrorsFailure([
      { field: "description", code: "too_long", max: 10000 },
      { field: "extra", code: "invalid_type" },
    ]);

    expect(failure.hint).toBe(
      "説明: 10000文字以内で入力してください。\nextra: 入力の形式が正しくありません。",
    );
  });
});

describe("parseKind", () => {
  test.each<[string, WorkItemKind]>([
    ["feature", "feature"],
    ["BUG", "bug"],
    ["機能", "feature"],
    [" 改善 ", "chore"],
  ])("reads %s", (text, kind) => {
    expect(parseKind(text)).toBe(kind);
  });

  test("rejects an unknown kind with the list of kinds", () => {
    expect(() => parseKind("epic")).toThrow(CliError);
  });
});
