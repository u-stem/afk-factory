import { describe, expect, test } from "bun:test";

import type { GithubOwnerFieldError } from "@/client/features/settings/api/github-owners-api";
import {
  describeGithubOwnerError,
  githubOwnerLimitNote,
  githubOwnerSaveFailureErrors,
} from "@/client/features/settings/lib/github-owner-errors";

describe("describeGithubOwnerError", () => {
  test.each<[string, GithubOwnerFieldError, string]>([
    ["required", { field: "name", code: "required" }, "入力してください。"],
    [
      "invalid_format",
      { field: "name", code: "invalid_format" },
      "GitHub のユーザー名か組織名を入力してください。",
    ],
    [
      "already_registered",
      { field: "name", code: "already_registered" },
      "この owner は登録済みです。",
    ],
    [
      "limit_reached",
      { field: "name", code: "limit_reached", max: 10 },
      "登録できるのは10件までです。",
    ],
    [
      "invalid_type",
      { field: "name", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
  ])("describes the error (%s)", (_case, error, message) => {
    const text = describeGithubOwnerError(error);

    expect(text).toBe(message);
  });
});

describe("githubOwnerSaveFailureErrors", () => {
  test("puts a rule error under the name field", () => {
    const errors = githubOwnerSaveFailureErrors({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "already_registered" }],
    });

    expect(errors).toEqual({
      fields: { name: "この owner は登録済みです。" },
      form: undefined,
    });
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)(
    "keeps a failure that belongs to no field apart (%s)",
    (reason, message) => {
      const errors = githubOwnerSaveFailureErrors({ ok: false, reason });

      expect(errors).toEqual({ fields: {}, form: message });
    },
  );
});

describe("githubOwnerLimitNote", () => {
  test("names the limit and how to add more", () => {
    const note = githubOwnerLimitNote(10);

    expect(note).toBe(
      "上限の10件に達しました。追加するには、どれかを外してください。",
    );
  });
});
