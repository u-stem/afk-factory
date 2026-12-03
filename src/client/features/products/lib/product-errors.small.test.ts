import { describe, expect, test } from "bun:test";

import type {
  NameFieldError,
  RepositoryFieldError,
} from "@/client/features/products/api/products-api";
import {
  describeNameError,
  describeRepositoryError,
  nameSaveFailureErrors,
  repositorySaveFailureErrors,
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

describe("describeRepositoryError", () => {
  test.each<[RepositoryFieldError["code"], string]>([
    ["required", "入力してください。"],
    ["invalid_format", "owner/name か GitHub の URL で入力してください。"],
    [
      "gh_unavailable",
      "gh で GitHub に問い合わせられませんでした。gh が入っているかと、ネットワークにつながっているかを確かめて、もう一度お試しください。",
    ],
    [
      "gh_unauthenticated",
      "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。",
    ],
    [
      "gh_token_rejected",
      "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした。トークンを確かめてから、もう一度お試しください。",
    ],
    [
      "not_found",
      "リポジトリが見つからないか、読む権限がありません。名前と、gh でログインしているアカウントを確かめてください。",
    ],
    ["already_registered", "このリポジトリは登録済みです。"],
    ["invalid_type", "入力の形式が正しくありません。"],
  ])("describes the error (%s)", (code, message) => {
    const text = describeRepositoryError({ field: "repository", code });

    expect(text).toBe(message);
  });
});

describe("repositorySaveFailureErrors", () => {
  test("puts an input error under the repository field", () => {
    const errors = repositorySaveFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });

    expect(errors).toEqual({
      fields: { repository: "このリポジトリは登録済みです。" },
      form: undefined,
    });
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)(
    "keeps a failure that belongs to no field apart (%s)",
    (reason, message) => {
      const errors = repositorySaveFailureErrors({ ok: false, reason });

      expect(errors).toEqual({ fields: {}, form: message });
    },
  );
});
