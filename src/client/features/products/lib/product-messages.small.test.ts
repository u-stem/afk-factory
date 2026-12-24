import { describe, expect, test } from "bun:test";

import {
  canRetryExtensionRestore,
  canRetryProductRestore,
  canRetryRepositoryRestore,
  deleteConfirmationTitle,
  extensionBoundMessage,
  extensionRemovedMessage,
  extensionRestoreFailureMessage,
  productDeletedMessage,
  productRestoreFailureMessage,
  reloadsOnExtensionRestoreFailure,
  removeRepositoryConfirmationMessage,
  removeRepositoryConfirmationTitle,
  REPOSITORY_IN_USE_MESSAGE,
  repositoryAddedMessage,
  repositoryRemovedMessage,
  repositoryRestoreFailureMessage,
  unassignedWorkItemsMessage,
} from "@/client/features/products/lib/product-messages";

describe("productDeletedMessage", () => {
  test("quotes the name and keeps the verb apart", () => {
    const message = productDeletedMessage("ブログ", false);

    expect(message).toEqual({ quoted: "ブログ", after: "を削除しました" });
  });

  test("tells that the scheduled checks were switched off", () => {
    expect(productDeletedMessage("ブログ", true)).toEqual({
      quoted: "ブログ",
      after: "を削除しました。定期の確認は切になりました。",
    });
  });
});

describe("deleteConfirmationTitle", () => {
  test("quotes the name in the question", () => {
    expect(deleteConfirmationTitle("ブログ")).toBe(
      "「ブログ」を削除しますか？",
    );
  });
});

describe("unassignedWorkItemsMessage", () => {
  test("tells how many work items become undecided", () => {
    expect(unassignedWorkItemsMessage(3)).toBe(
      "3件の作業項目が未定になります。",
    );
  });
});

describe("productRestoreFailureMessage", () => {
  test.each([
    ["name_taken", "同じ名前のプロダクトがあるため戻せません。"],
    ["not_found", "このプロダクトは見つかりません。"],
    ["network", "元に戻せませんでした。もう一度お試しください。"],
    ["server", "元に戻せませんでした。もう一度お試しください。"],
  ] as const)("describes the failure (%s)", (reason, expected) => {
    const message = productRestoreFailureMessage(reason);

    expect(message).toBe(expected);
  });
});

describe("canRetryProductRestore", () => {
  test.each(["network", "server"] as const)(
    "offers a retry for a failure that may pass next time (%s)",
    (reason) => {
      const retry = canRetryProductRestore(reason);

      expect(retry).toBe(true);
    },
  );

  test.each(["name_taken", "not_found"] as const)(
    "offers no retry for a failure that repeats (%s)",
    (reason) => {
      const retry = canRetryProductRestore(reason);

      expect(retry).toBe(false);
    },
  );
});

describe("repositoryAddedMessage", () => {
  test("names the repository", () => {
    const message = repositoryAddedMessage("acme/blog-web");

    expect(message).toBe("acme/blog-web を追加しました。");
  });
});

describe("repositoryRemovedMessage", () => {
  test("names the repository", () => {
    const message = repositoryRemovedMessage("acme/blog-web", false);

    expect(message).toBe("acme/blog-web を外しました。");
  });

  test("tells that the settings of the scheduled checks are gone", () => {
    expect(repositoryRemovedMessage("acme/blog-web", true)).toBe(
      "acme/blog-web を外しました。定期の確認の設定も消えました。",
    );
  });
});

describe("repositoryRestoreFailureMessage", () => {
  test.each([
    [
      "invalid",
      "invalid",
      "already_registered",
      "このリポジトリは登録済みです。",
    ],
    [
      "unavailable",
      "unavailable",
      "gh_timeout",
      "GitHub に問い合わせられません（時間切れ）。",
    ],
  ] as const)(
    "describes why the server refused the restore (%s)",
    (_case, reason, code, expected) => {
      const message = repositoryRestoreFailureMessage({
        ok: false,
        reason,
        errors: [{ field: "repository", code }],
      });

      expect(message).toBe(expected);
    },
  );

  test("falls back to the general message for a refusal without a reason", () => {
    const message = repositoryRestoreFailureMessage({
      ok: false,
      reason: "invalid",
      errors: [],
    });

    expect(message).toBe("元に戻せませんでした。もう一度お試しください。");
  });

  test.each([
    ["not_found", "このプロダクトは見つかりません。"],
    ["network", "元に戻せませんでした。もう一度お試しください。"],
    ["server", "元に戻せませんでした。もう一度お試しください。"],
  ] as const)("describes the failure (%s)", (reason, expected) => {
    const message = repositoryRestoreFailureMessage({ ok: false, reason });

    expect(message).toBe(expected);
  });
});

describe("canRetryRepositoryRestore", () => {
  test.each(["network", "server", "unavailable"] as const)(
    "offers a retry for a failure that may pass next time (%s)",
    (reason) => {
      const retry = canRetryRepositoryRestore(reason);

      expect(retry).toBe(true);
    },
  );

  test.each(["invalid", "not_found"] as const)(
    "offers no retry for a failure that repeats (%s)",
    (reason) => {
      const retry = canRetryRepositoryRestore(reason);

      expect(retry).toBe(false);
    },
  );
});

describe("repository removal texts", () => {
  test("names the repository in the confirmation title", () => {
    expect(removeRepositoryConfirmationTitle("acme/blog-web")).toBe(
      "「acme/blog-web」を外しますか？",
    );
  });

  test("tells how many items need a repository again", () => {
    expect(removeRepositoryConfirmationMessage(2)).toBe(
      "着手待ち、失敗、マージ後の CI 待ちの2件の作業項目がこのリポジトリを選んでいます。外すと、着手待ちと失敗の項目はリポジトリを選び直すまで始まりません。マージ後の CI 待ちの項目は、CI を待たずに完了になります。",
    );
  });

  test("tells why it cannot be removed", () => {
    expect(REPOSITORY_IN_USE_MESSAGE).toBe(
      "作業の途中の項目が使っているので外せません。",
    );
  });
});

describe("extensionBoundMessage", () => {
  test("names the repository that was bound", () => {
    expect(extensionBoundMessage("acme/kit")).toBe(
      "acme/kit を拡張リポジトリに結びました。",
    );
  });
});

describe("extensionRemovedMessage", () => {
  test("names the repository that was removed", () => {
    expect(extensionRemovedMessage("acme/kit")).toBe(
      "acme/kit を拡張リポジトリから外しました。",
    );
  });
});

describe("extensionRestoreFailureMessage", () => {
  test.each([
    [
      "refused",
      {
        ok: false,
        reason: "invalid",
        errors: [{ field: "extension", code: "registered_as_work_repository" }],
      },
      "このリポジトリは作業するリポジトリに登録してあるため結べません。",
    ],
    [
      "gh",
      {
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: "gh_timeout" }],
      },
      "GitHub に問い合わせられません（時間切れ）。",
    ],
    [
      "no error in the body",
      { ok: false, reason: "invalid", errors: [] },
      "元に戻せませんでした。もう一度お試しください。",
    ],
    [
      "occupied",
      { ok: false, reason: "occupied" },
      "別のリポジトリを結んであるので戻せません。",
    ],
    [
      "product gone",
      { ok: false, reason: "not_found" },
      "このプロダクトは見つかりません。",
    ],
    [
      "network",
      { ok: false, reason: "network" },
      "元に戻せませんでした。もう一度お試しください。",
    ],
  ] as const)("describes the failure (%s)", (_case, failure, expected) => {
    expect(extensionRestoreFailureMessage(failure)).toBe(expected);
  });
});

describe("canRetryExtensionRestore", () => {
  test.each(["network", "server", "unavailable"] as const)(
    "offers a retry for a failure that may pass next time (%s)",
    (reason) => {
      expect(canRetryExtensionRestore(reason)).toBe(true);
    },
  );

  test.each(["invalid", "not_found", "occupied"] as const)(
    "offers no retry for a failure that stays (%s)",
    (reason) => {
      expect(canRetryExtensionRestore(reason)).toBe(false);
    },
  );
});

describe("reloadsOnExtensionRestoreFailure", () => {
  test.each(["invalid", "occupied"] as const)(
    "reloads the screen for a refusal (%s)",
    (reason) => {
      expect(reloadsOnExtensionRestoreFailure(reason)).toBe(true);
    },
  );

  test.each(["unavailable", "not_found", "network", "server"] as const)(
    "leaves the screen alone for a failure that changed nothing (%s)",
    (reason) => {
      expect(reloadsOnExtensionRestoreFailure(reason)).toBe(false);
    },
  );
});
