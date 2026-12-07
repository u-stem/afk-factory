import { describe, expect, test } from "bun:test";

import { fieldErrorsFailure, parseKind } from "@/cli/commands/shared";
import { CliError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import type { WorkItemKind } from "@/shared/api-types";

describe("fieldErrorsFailure", () => {
  test("names each field in the words of the screen", () => {
    const failure = fieldErrorsFailure(
      toSafe([
        { field: "description", code: "too_long", max: 10000 },
        { field: "extra", code: "invalid_type" },
      ]),
    );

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
