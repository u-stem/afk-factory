import { describe, expect, test } from "bun:test";

import type {
  NameFieldError,
  RepositoryFieldError,
} from "@/client/features/products/api/products-api";
import {
  describeNameError,
  describeRepositoryError,
  nameSaveFailureErrors,
  repositorySaveFeedback,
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
  test.each<[string, RepositoryFieldError, string]>([
    [
      "required",
      { field: "repository", code: "required" },
      "入力してください。",
    ],
    [
      "invalid_format",
      { field: "repository", code: "invalid_format" },
      "owner/name か GitHub の URL で入力してください。",
    ],
    [
      "owner_required",
      { field: "repository", code: "owner_required" },
      "owner/name か GitHub の URL で入力してください。設定で owner を登録すると、名前だけで登録できます。",
    ],
    [
      "gh_unavailable",
      { field: "repository", code: "gh_unavailable" },
      "gh で GitHub に問い合わせられませんでした。gh が入っているかと、ネットワークにつながっているかを確かめて、もう一度お試しください。",
    ],
    [
      "gh_unauthenticated",
      { field: "repository", code: "gh_unauthenticated" },
      "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。",
    ],
    [
      "gh_token_rejected",
      { field: "repository", code: "gh_token_rejected" },
      "GH_TOKEN または GITHUB_TOKEN のトークンを GitHub が受け付けませんでした。トークンを確かめてから、もう一度お試しください。",
    ],
    [
      "not_found",
      { field: "repository", code: "not_found" },
      "リポジトリが見つからないか、読む権限がありません。名前と、gh でログインしているアカウントを確かめてください。",
    ],
    [
      "not_found under one owner",
      {
        field: "repository",
        code: "not_found",
        searched: { name: "blog-web", owners: ["acme"] },
      },
      "acme に blog-web が見つかりません。",
    ],
    [
      "not_found under two owners",
      {
        field: "repository",
        code: "not_found",
        searched: { name: "blog-web", owners: ["acme", "me"] },
      },
      "acme、me のどちらにも blog-web が見つかりません。",
    ],
    [
      "not_found under three owners",
      {
        field: "repository",
        code: "not_found",
        searched: { name: "blog-web", owners: ["acme", "me", "octo"] },
      },
      "acme、me、octo のいずれにも blog-web が見つかりません。",
    ],
    [
      "ambiguous",
      { field: "repository", code: "ambiguous", candidates: [] },
      "複数の owner に見つかりました。登録するリポジトリを選んでください。",
    ],
    [
      "already_registered",
      { field: "repository", code: "already_registered" },
      "このリポジトリは登録済みです。",
    ],
    [
      "invalid_type",
      { field: "repository", code: "invalid_type" },
      "入力の形式が正しくありません。",
    ],
  ])("describes the error (%s)", (_case, error, message) => {
    const text = describeRepositoryError(error);

    expect(text).toBe(message);
  });
});

describe("repositorySaveFeedback", () => {
  const CANDIDATES = [
    { fullName: "acme/blog-web", isFork: false, parent: null },
    { fullName: "me/blog-web", isFork: true, parent: "acme/blog-web" },
  ];

  test("puts an input error under the repository field", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });

    expect(feedback.errors).toEqual({
      fields: { repository: "このリポジトリは登録済みです。" },
      form: undefined,
    });
  });

  test("announces the input error", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });

    expect(feedback.announcement).toBe("このリポジトリは登録済みです。");
  });

  test("offers the candidates of an ambiguous name", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [
        { field: "repository", code: "ambiguous", candidates: CANDIDATES },
      ],
    });

    expect(feedback.candidates).toEqual(CANDIDATES);
  });

  test("does not mark an ambiguous name as a field error", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [
        { field: "repository", code: "ambiguous", candidates: CANDIDATES },
      ],
    });

    expect(feedback.errors).toEqual({ fields: {}, form: undefined });
  });

  test("announces the candidates of an ambiguous name", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [
        { field: "repository", code: "ambiguous", candidates: CANDIDATES },
      ],
    });

    expect(feedback.announcement).toBe(
      "複数の owner に見つかりました。登録するリポジトリを選んでください。",
    );
  });

  test.each([
    ["owner_required", "owner_required", true],
    ["another error", "not_found", false],
  ] as const)(
    "links to the owner settings only when an owner is required (%s)",
    (_case, code, linksToOwners) => {
      const feedback = repositorySaveFeedback({
        ok: false,
        reason: "invalid",
        errors: [{ field: "repository", code }],
      });

      expect(feedback.linksToOwners).toBe(linksToOwners);
    },
  );

  test("puts an error without a field apart", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [{ field: "", code: "invalid_type" }],
    });

    expect(feedback.errors).toEqual({
      fields: {},
      form: "入力の形式が正しくありません。",
    });
  });

  test("announces nothing for a refusal without a reason", () => {
    const feedback = repositorySaveFeedback({
      ok: false,
      reason: "invalid",
      errors: [],
    });

    expect(feedback.announcement).toBe("");
  });

  test.each([
    ["network", "サーバーに接続できませんでした。もう一度お試しください。"],
    ["server", "サーバーでエラーが起きました。もう一度お試しください。"],
  ] as const)(
    "keeps a failure that belongs to no field apart (%s)",
    (reason, message) => {
      const feedback = repositorySaveFeedback({ ok: false, reason });

      expect(feedback).toEqual({
        errors: { fields: {}, form: message },
        candidates: [],
        linksToOwners: false,
        announcement: message,
      });
    },
  );
});
