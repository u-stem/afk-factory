import { describe, expect, test } from "bun:test";

import {
  createdMessage,
  createFailureErrors,
  createPlan,
  defaultRepositoryName,
  describeCreateError,
  EXTENSION_TEMPLATE_FILES,
  FACTORY_HELD_MESSAGE,
  GIT_IDENTITY_UNUSABLE_MESSAGE,
  NEUTRAL_REPOSITORY_NAME,
  notLinkedNotice,
  notLinkedToast,
  OCCUPIED_MESSAGE,
  reasonOfServerCode,
  TEMPLATE_UNREADABLE_MESSAGE,
  UNKNOWN_RESULT_MESSAGE,
} from "@/client/features/products/lib/create-extension";
import { NO_ERRORS } from "@/client/lib/form-errors";
import { code, plain } from "@/client/lib/text-parts";

describe("defaultRepositoryName", () => {
  test.each([
    ["afk-factory", "afk-factory-extension"],
    ["My Blog", "my-blog-extension"],
    ["Blog!!", "blog-extension"],
    ["blog.v2_beta", "blog.v2_beta-extension"],
    ["ブログ blog", "blog-extension"],
    ["  Store  Front  ", "store-front-extension"],
    ["a--b", "a-b-extension"],
  ])("derives a name from the product name %s", (product, expected) => {
    expect(defaultRepositoryName(product)).toBe(expected);
  });

  test.each([
    ["Japanese only", "ブログ"],
    ["symbols only", "!!!"],
    ["empty", ""],
    ["dots only", "..."],
  ])("falls back to a neutral name for %s", (_case, product) => {
    expect(defaultRepositoryName(product)).toBe(NEUTRAL_REPOSITORY_NAME);
  });

  test("keeps the name within the limit of GitHub", () => {
    expect(defaultRepositoryName("a".repeat(300)).length).toBeLessThanOrEqual(
      100,
    );
  });

  test("does not end the derived part with a separator after cutting it", () => {
    expect(defaultRepositoryName(`${"a".repeat(79)}-bbb`)).toBe(
      `${"a".repeat(79)}-extension`,
    );
  });
});

describe("createPlan", () => {
  test("says the account of the user when there is no owner", () => {
    expect(createPlan("blog-extension")[0]).toEqual([
      plain("あなたの GitHub アカウントの下に非公開のリポジトリ "),
      code("blog-extension"),
      plain(" を作ります。"),
    ]);
  });

  test("says the owner that was typed", () => {
    expect(createPlan("acme/blog-extension")[0]).toEqual([
      code("acme"),
      plain(" の下に非公開のリポジトリ "),
      code("blog-extension"),
      plain(" を作ります。"),
    ]);
  });

  test("leaves the name out until one is typed", () => {
    expect(createPlan("  ")[0]).toEqual([
      plain("あなたの GitHub アカウントの下に非公開のリポジトリを作ります。"),
    ]);
  });

  test("leaves the name out while only the owner is typed", () => {
    expect(createPlan("acme/")[0]).toEqual([
      code("acme"),
      plain(" の下に非公開のリポジトリを作ります。"),
    ]);
  });

  test("names the two files of the template", () => {
    expect(createPlan("x")[1]).toEqual([
      code("README.md"),
      plain(" と "),
      code("settings.json"),
      plain(" を最初のコミットとして push します。"),
    ]);
  });

  test("keeps the list of files in the order of the plan", () => {
    expect(EXTENSION_TEMPLATE_FILES).toEqual(["README.md", "settings.json"]);
  });

  test("says that the repository is linked to the product", () => {
    expect(createPlan("x")[2]).toEqual([
      plain("作ったリポジトリをこのプロダクトの拡張リポジトリに設定します。"),
    ]);
  });
});

describe("describeCreateError", () => {
  test.each([
    [{ field: "name", code: "required" }, "入力してください。"],
    [
      { field: "name", code: "too_long", max: 100 },
      "100文字以内で入力してください。",
    ],
    [
      { field: "name", code: "invalid_format" },
      "名前だけか「組織/名前」の形で入力してください。",
    ],
    [
      { field: "name", code: "invalid_owner" },
      "組織の名前に使えない文字があります。英数字とハイフンだけを使えます。",
    ],
    [
      { field: "name", code: "invalid_name" },
      "名前に使えない文字があります。英数字と . _ - だけを使えます。",
    ],
    [
      { field: "name", code: "name_taken" },
      "同じ名前のリポジトリがすでにあります。",
    ],
    [
      { field: "name", code: "owner_denied" },
      "この組織かユーザーには作れません。名前と、作成する権限を確認してください。",
    ],
    [
      { field: "name", code: "rejected" },
      "GitHub が作成を受け付けませんでした。名前と権限を確認してください。",
    ],
    [{ field: "name", code: "invalid_type" }, "入力の形式が正しくありません。"],
    [
      { field: "name", code: "gh_unauthenticated" },
      "gh でログインできていません。gh auth login でログインしてからもう一度試してください。",
    ],
    [
      { field: "name", code: "gh_timeout" },
      "GitHub に問い合わせられません（時間切れ）。",
    ],
  ] as const)("describes %o", (error, text) => {
    expect(describeCreateError(error)).toBe(text);
  });
});

describe("createFailureErrors", () => {
  test("puts the error of the name under the field", () => {
    expect(
      createFailureErrors({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    ).toEqual({
      fields: { name: "同じ名前のリポジトリがすでにあります。" },
      form: undefined,
    });
  });

  test("puts a failure of gh under the field too", () => {
    expect(
      createFailureErrors({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "name", code: "gh_network" }],
      }).fields.name,
    ).toBe("GitHub に接続できません。");
  });

  test("says what happened and that nothing was created at the bound", () => {
    expect(
      createFailureErrors({ ok: false, reason: "rate_limited", limit: 5 }),
    ).toEqual({
      ...NO_ERRORS,
      form: "1時間に作れるリポジトリは5個までです。何も作っていません。しばらくしてからもう一度試してください。",
    });
  });

  test("says that nothing was created when the template cannot be read", () => {
    expect(
      createFailureErrors({ ok: false, reason: "template_unreadable" }),
    ).toEqual({ ...NO_ERRORS, form: TEMPLATE_UNREADABLE_MESSAGE });
  });

  test("says that nothing was created when the git name or email is not usable", () => {
    expect(
      createFailureErrors({ ok: false, reason: "git_identity_unusable" }),
    ).toEqual({ ...NO_ERRORS, form: GIT_IDENTITY_UNUSABLE_MESSAGE });
  });

  test("says that nothing was created while the factory holds new work", () => {
    expect(createFailureErrors({ ok: false, reason: "factory_held" })).toEqual({
      ...NO_ERRORS,
      form: FACTORY_HELD_MESSAGE,
    });
  });

  test("tells where to set the git name and email", () => {
    expect(GIT_IDENTITY_UNUSABLE_MESSAGE).toBe(
      "git の名前とメールアドレス（user.name と user.email）が設定されていないか、使えない形なので何も作っていません。git config --global で設定してからもう一度試してください。",
    );
  });

  test.each(["unconfirmed", "network", "server"] as const)(
    "says that it is not known whether it was created (%s)",
    (reason) => {
      expect(createFailureErrors({ ok: false, reason })).toEqual({
        ...NO_ERRORS,
        form: UNKNOWN_RESULT_MESSAGE,
      });
    },
  );
});

describe("reasonOfServerCode", () => {
  test.each([
    ["template_unreadable", "template_unreadable"],
    ["git_identity_unusable", "git_identity_unusable"],
    ["a code that this screen does not know", "server"],
  ] as const)("maps %s to the reason %s", (code, expected) => {
    expect(reasonOfServerCode(code)).toBe(expected);
  });
});

describe("the messages of the result", () => {
  test("confirms what was created and linked in one sentence", () => {
    expect(createdMessage("acme/blog-extension", true)).toBe(
      "「acme/blog-extension」を作って拡張リポジトリに設定しました。",
    );
  });

  test("says in one sentence that the template could not be pushed", () => {
    expect(createdMessage("acme/blog-extension", false)).toBe(
      "「acme/blog-extension」を作って設定しましたが、テンプレートを push できませんでした。",
    );
  });

  test("says in the toast that a repository exists but is not linked", () => {
    expect(notLinkedToast("acme/blog-extension")).toBe(
      "「acme/blog-extension」を GitHub に作りましたが、拡張リポジトリに設定できませんでした。",
    );
  });

  test("tells how to link a repository that was created", () => {
    expect(notLinkedNotice("acme/blog-extension", true)).toBe(
      "「acme/blog-extension」を GitHub に作りましたが、拡張リポジトリに設定できませんでした。欄の一覧を再読み込みして選ぶと設定できます。それでも設定できないときは GitHub で確認してください。不要なら GitHub で削除できます。",
    );
  });

  test("tells that the template is missing from a repository that was created", () => {
    expect(notLinkedNotice("acme/blog-extension", false)).toBe(
      "「acme/blog-extension」を GitHub に作りましたが、テンプレートを push できず、拡張リポジトリにも設定できませんでした。欄の一覧を再読み込みして選ぶと設定できます。それでも設定できないときは GitHub で確認してください。不要なら GitHub で削除できます。",
    );
  });

  test("says that nothing was created when another screen linked one", () => {
    expect(OCCUPIED_MESSAGE).toBe(
      "別の画面で拡張リポジトリを設定したので、何も作りませんでした。",
    );
  });
});
