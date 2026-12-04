import { describe, expect, test } from "bun:test";

import {
  canRetryProductRestore,
  canRetryRepositoryRestore,
  deleteConfirmationTitle,
  productDeletedMessage,
  productRestoreFailureMessage,
  repositoryAddedMessage,
  repositoryRemovedMessage,
  repositoryRestoreFailureMessage,
  unassignedWorkItemsMessage,
} from "@/client/features/products/lib/product-messages";

describe("productDeletedMessage", () => {
  test("quotes the name and keeps the verb apart", () => {
    const message = productDeletedMessage("ブログ");

    expect(message).toEqual({ quoted: "ブログ", after: "を削除しました" });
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
      "3 件の作業項目が未定になります。",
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
    const message = repositoryRemovedMessage("acme/blog-web");

    expect(message).toBe("acme/blog-web を外しました。");
  });
});

describe("repositoryRestoreFailureMessage", () => {
  test("describes why the server refused the restore", () => {
    const message = repositoryRestoreFailureMessage({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });

    expect(message).toBe("このリポジトリは登録済みです。");
  });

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
  test.each(["network", "server"] as const)(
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
