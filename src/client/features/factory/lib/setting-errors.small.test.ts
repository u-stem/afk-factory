import { describe, expect, test } from "bun:test";

import type { SettingsFieldError } from "@/client/features/factory/api/factory-api";
import {
  commitSignatureFailureMessages,
  issueLabelFailureMessages,
  settingErrorMessage,
} from "@/client/features/factory/lib/setting-errors";

describe("settingErrorMessage", () => {
  test.each<[string, SettingsFieldError, string]>([
    [
      "an integer range",
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
      "5 から 480 の整数で入れてください。",
    ],
    [
      "a range of any number",
      {
        field: "budgetUsd",
        code: "out_of_range",
        min: 0.5,
        max: 100,
        integer: false,
      },
      "0.5 から 100 の数で入れてください。",
    ],
    [
      "not a finite number",
      { field: "budgetUsd", code: "invalid_value" },
      "数で入れてください。",
    ],
    [
      "not a number in the body",
      { field: "usageThresholdPercent", code: "invalid_type" },
      "数で入れてください。",
    ],
  ])("builds a sentence from the error (%s)", (_case, error, message) => {
    expect(settingErrorMessage(error)).toBe(message);
  });

  test.each<[string, SettingsFieldError, string]>([
    [
      "an integer range",
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
      "時間は 5 から 480 の整数で入れてください。",
    ],
    [
      "not a number",
      { field: "timeLimitMinutes", code: "invalid_value" },
      "時間は数で入れてください。",
    ],
  ])(
    "starts with the field name when one is given (%s)",
    (_case, error, message) => {
      expect(settingErrorMessage(error, "時間")).toBe(message);
    },
  );
});

describe("issueLabelFailureMessages", () => {
  test.each<[string, SettingsFieldError, string]>([
    [
      "an empty prefix",
      { field: "issueLabelPrefix", code: "required" },
      "入力してください。",
    ],
    [
      "characters that are not allowed",
      { field: "issueLabelPrefix", code: "invalid_value" },
      "小文字の英数字とハイフンで、先頭は英数字にしてください。",
    ],
    [
      "a prefix that is too long",
      { field: "issueLabelPrefix", code: "too_long", max: 44 },
      "44文字以内で入力してください。",
    ],
    [
      "a body of the wrong shape",
      { field: "issueLabelPrefix", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
    [
      "a range that the prefix never gets",
      {
        field: "issueLabelPrefix",
        code: "out_of_range",
        min: 1,
        max: 2,
        integer: true,
      },
      "入力の形式が正しくありません。",
    ],
    [
      "a lock that the prefix never gets",
      { field: "issueLabelPrefix", code: "locked" },
      "入力の形式が正しくありません。",
    ],
    [
      "a reason of the commit signature that the prefix never gets",
      { field: "issueLabelPrefix", code: "closing_reference" },
      "入力の形式が正しくありません。",
    ],
  ])("puts the error under the prefix field (%s)", (_case, error, message) => {
    const messages = issueLabelFailureMessages({
      ok: false,
      reason: "invalid",
      errors: [error],
    });

    expect(messages).toEqual({ field: message, form: undefined });
  });

  test("puts an error that belongs to no field near the save action", () => {
    const messages = issueLabelFailureMessages({
      ok: false,
      reason: "invalid",
      errors: [{ field: "", code: "invalid_type" }],
    });

    expect(messages).toEqual({
      field: undefined,
      form: "入力の形式が正しくありません。",
    });
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度試してください。"],
    ["server", "サーバーでエラーが起きました。もう一度試してください。"],
  ] as const)(
    "puts a failure of the connection near the save action (%s)",
    (reason, message) => {
      const messages = issueLabelFailureMessages({ ok: false, reason });

      expect(messages).toEqual({ field: undefined, form: message });
    },
  );
});

describe("commitSignatureFailureMessages", () => {
  test.each<[string, SettingsFieldError, string]>([
    [
      "an empty signature",
      { field: "commitSignature", code: "required" },
      "入力してください。",
    ],
    [
      "a line that is too long",
      { field: "commitSignature", code: "line_too_long", max: 12 },
      "1行は12文字以内にしてください。",
    ],
    [
      "too many lines",
      { field: "commitSignature", code: "too_many_lines", max: 3 },
      "空の行も数えて、3行以内にしてください。",
    ],
    [
      "a character that cannot be used",
      { field: "commitSignature", code: "unusable_character" },
      "タブか見えない文字が入っています。一部の絵文字も、見えない文字を含むため使えません。",
    ],
    [
      "a reference that closes an issue",
      { field: "commitSignature", code: "closing_reference" },
      "Issue を閉じる語の後に、Issue の番号や URL を続けないでください。",
    ],
    [
      "a co-author line that GitHub cannot read",
      { field: "commitSignature", code: "malformed_co_author" },
      "Co-Authored-By の行は「名前 <メールアドレス>」の形で書いてください。",
    ],
    [
      "a value that is not text",
      { field: "commitSignature", code: "invalid_value" },
      "入力の形式が正しくありません。",
    ],
    [
      "a range that the signature never gets",
      {
        field: "commitSignature",
        code: "out_of_range",
        min: 1,
        max: 2,
        integer: true,
      },
      "入力の形式が正しくありません。",
    ],
  ])("puts the reason under the field (%s)", (_case, error, message) => {
    const messages = commitSignatureFailureMessages({
      ok: false,
      reason: "invalid",
      errors: [error],
    });

    expect(messages).toEqual({ field: message, form: undefined });
  });

  test("puts a failure of the connection near the save action", () => {
    const messages = commitSignatureFailureMessages({
      ok: false,
      reason: "network",
    });

    expect(messages).toEqual({
      field: undefined,
      form: "サーバーに接続できませんでした。もう一度試してください。",
    });
  });
});
