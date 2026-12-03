import { describe, expect, test } from "bun:test";

import type {
  GithubOwnerFieldError,
  GithubOwnerSaveFailure,
} from "@/client/features/settings/api/github-owners-api";
import {
  describeGithubOwnerError,
  githubOwnerAddRefusal,
  githubOwnerLimitNote,
  reloadsOnAddFailure,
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

describe("githubOwnerAddRefusal", () => {
  const REGISTERED: GithubOwnerSaveFailure = {
    ok: false,
    reason: "invalid",
    errors: [{ field: "name", code: "already_registered" }],
  };
  const LIMIT: GithubOwnerSaveFailure = {
    ok: false,
    reason: "invalid",
    errors: [{ field: "name", code: "limit_reached", max: 10 }],
  };

  test.each<[string, GithubOwnerSaveFailure, object]>([
    ["already_registered", REGISTERED, { name: "この owner は登録済みです。" }],
    ["limit_reached", LIMIT, {}],
  ])(
    "puts only a refusal that the screen does not show elsewhere under the name field (%s)",
    (_case, failure, fields) => {
      const refusal = githubOwnerAddRefusal(failure);

      expect(refusal.errors).toEqual({ fields, form: undefined });
    },
  );

  test.each<[string, GithubOwnerSaveFailure, string]>([
    ["already_registered", REGISTERED, "この owner は登録済みです。"],
    [
      "limit_reached",
      LIMIT,
      "上限の10件に達しました。追加するには、どれかを外してください。",
    ],
    ["no reason", { ok: false, reason: "invalid", errors: [] }, ""],
  ])(
    "announces the text shown under the input (%s)",
    (_case, failure, announcement) => {
      const refusal = githubOwnerAddRefusal(failure);

      expect(refusal.announcement).toBe(announcement);
    },
  );

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)(
    "keeps a failure that belongs to no field apart (%s)",
    (reason, message) => {
      const refusal = githubOwnerAddRefusal({ ok: false, reason });

      expect(refusal).toEqual({
        errors: { fields: {}, form: message },
        announcement: message,
      });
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

describe("reloadsOnAddFailure", () => {
  test.each<[string, GithubOwnerSaveFailure]>([
    [
      "already_registered",
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "already_registered" }],
      },
    ],
    [
      "limit_reached",
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "limit_reached", max: 10 }],
      },
    ],
  ])(
    "reloads when the list on the screen may be out of date (%s)",
    (_case, failure) => {
      const reloads = reloadsOnAddFailure(failure);

      expect(reloads).toBe(true);
    },
  );

  test.each<[string, GithubOwnerSaveFailure]>([
    [
      "invalid_format",
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "invalid_format" }],
      },
    ],
    ["network", { ok: false, reason: "network" }],
    ["server", { ok: false, reason: "server" }],
  ])(
    "keeps the list when the refusal says nothing about it (%s)",
    (_case, failure) => {
      const reloads = reloadsOnAddFailure(failure);

      expect(reloads).toBe(false);
    },
  );
});
