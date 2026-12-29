import { describe, expect, test } from "bun:test";

import type { NameFieldError } from "@/client/features/products/api/products-api";
import {
  candidateListMessage,
  describeExtensionError,
  describeNameError,
  describeRepositoryError,
  extensionSaveErrors,
  issueLabelFailureMessages,
  nameSaveFailureErrors,
  nameSaveFailureMessages,
  repositorySaveErrors,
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
    ["network", "サーバーに接続できませんでした。もう一度試してください。"],
    ["server", "サーバーでエラーが起きました。もう一度試してください。"],
  ] as const)(
    "puts a failure that belongs to no field near the save action (%s)",
    (reason, message) => {
      const errors = nameSaveFailureErrors({ ok: false, reason });

      expect(errors).toEqual({ fields: {}, form: message });
    },
  );
});

describe("describeRepositoryError", () => {
  test.each([
    ["not found", "not_found", "リポジトリが見つかりません。"],
    [
      "outside",
      "owner_outside",
      "リポジトリがあなたか所属する組織の下にありません。",
    ],
    ["no push", "no_push", "リポジトリに push できません。"],
    ["archived", "archived", "リポジトリがアーカイブされています。"],
    ["registered", "already_registered", "このリポジトリは登録済みです。"],
    [
      "extension",
      "registered_as_extension",
      "このリポジトリは拡張リポジトリに設定されているため登録できません。",
    ],
    ["bad body", "invalid_type", "入力の形式が正しくありません。"],
    [
      "no login",
      "gh_unauthenticated",
      "gh でログインできていません。gh auth login でログインしてからもう一度試してください。",
    ],
    [
      "token",
      "gh_token_rejected",
      "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした。トークンを確認してからもう一度試してください。",
    ],
    ["missing gh", "gh_missing", "gh が見つかりません。"],
    ["timeout", "gh_timeout", "GitHub に問い合わせられません（時間切れ）。"],
    ["network", "gh_network", "GitHub に接続できません。"],
    [
      "rate limit",
      "gh_rate_limited",
      "GitHub への問い合わせの回数が上限に達しました。",
    ],
    ["unexpected", "gh_unexpected", "GitHub の応答を読み取れませんでした。"],
  ] as const)("describes the error (%s)", (_case, code, message) => {
    expect(describeRepositoryError({ field: "repository", code })).toBe(
      message,
    );
  });
});

describe("repositorySaveErrors", () => {
  test("puts a gh failure under the repository field", () => {
    expect(
      repositorySaveErrors({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "repository", code: "gh_network" }],
      }).fields.repository,
    ).toBe("GitHub に接続できません。");
  });

  test("puts a connection failure on the form", () => {
    expect(repositorySaveErrors({ ok: false, reason: "network" }).form).toBe(
      "サーバーに接続できませんでした。もう一度試してください。",
    );
  });
});

describe("candidateListMessage", () => {
  test.each([
    [
      "gh failure",
      { ok: false, reason: "gh", code: "gh_timeout" },
      "GitHub に問い合わせられません（時間切れ）。",
    ],
    [
      "server",
      { ok: false, reason: "server" },
      "サーバーでエラーが起きました。もう一度試してください。",
    ],
  ] as const)(
    "describes why the list could not be read (%s)",
    (_case, failure, message) => {
      expect(candidateListMessage(failure)).toBe(message);
    },
  );
});

describe("describeExtensionError", () => {
  test.each([
    [
      "work repository",
      "registered_as_work_repository",
      "このリポジトリは作業するリポジトリに登録されているため設定できません。",
    ],
    ["not found", "not_found", "リポジトリが見つかりません。"],
    ["no push", "no_push", "リポジトリに push できません。"],
    ["bad body", "invalid_type", "入力の形式が正しくありません。"],
    ["gh", "gh_network", "GitHub に接続できません。"],
  ] as const)("describes the error (%s)", (_case, code, message) => {
    expect(describeExtensionError({ field: "extension", code })).toBe(message);
  });
});

describe("extensionSaveErrors", () => {
  test("puts a refusal under the extension field", () => {
    expect(
      extensionSaveErrors({
        ok: false,
        reason: "invalid",
        errors: [{ field: "extension", code: "registered_as_work_repository" }],
      }).fields.extension,
    ).toBe(
      "このリポジトリは作業するリポジトリに登録されているため設定できません。",
    );
  });

  test("puts a gh failure under the extension field", () => {
    expect(
      extensionSaveErrors({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: "gh_network" }],
      }).fields.extension,
    ).toBe("GitHub に接続できません。");
  });

  test("puts a connection failure on the form", () => {
    expect(extensionSaveErrors({ ok: false, reason: "network" }).form).toBe(
      "サーバーに接続できませんでした。もう一度試してください。",
    );
  });
});

describe("issueLabelFailureMessages", () => {
  test("puts a rule error under the prefix field", () => {
    const messages = issueLabelFailureMessages({
      ok: false,
      reason: "invalid",
      errors: [{ field: "prefix", code: "too_long", max: 44 }],
    });

    expect(messages).toEqual({
      field: "44文字以内で入力してください。",
      form: undefined,
    });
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
    ["not_found", "このプロダクトは見つかりません。"],
    ["network", "サーバーに接続できませんでした。もう一度試してください。"],
    ["server", "サーバーでエラーが起きました。もう一度試してください。"],
  ] as const)(
    "puts a failure that belongs to no field near the save action (%s)",
    (reason, message) => {
      const messages = issueLabelFailureMessages({ ok: false, reason });

      expect(messages).toEqual({ field: undefined, form: message });
    },
  );
});

describe("nameSaveFailureMessages", () => {
  test("puts a rule error under the field", () => {
    const messages = nameSaveFailureMessages({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "required" }],
    });

    expect(messages).toEqual({ field: "入力してください。", form: undefined });
  });

  test("puts a failure that belongs to no field near the save action", () => {
    const messages = nameSaveFailureMessages({ ok: false, reason: "network" });

    expect(messages).toEqual({
      field: undefined,
      form: "サーバーに接続できませんでした。もう一度試してください。",
    });
  });
});
