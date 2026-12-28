import { describe, expect, test } from "bun:test";

import {
  settingsTarget,
  type SettingsTargetItem,
} from "@/client/features/work-items/lib/settings-link";

// 設定の画面で解く、着手できないタスク。テストごとに、見たい欄だけを上書きする。
function blocked(overrides: Partial<SettingsTargetItem> = {}) {
  return {
    status: "todo",
    startBlocker: "no_push",
    productId: "product-a",
    repository: "acme/web",
    ...overrides,
  } satisfies SettingsTargetItem;
}

describe("settingsTarget", () => {
  test.each([["todo"], ["paused"]] as const)(
    "leads a blocked item to its repository's row (%s)",
    (status) => {
      expect(settingsTarget(blocked({ status }))).toEqual({
        productId: "product-a",
        repository: "acme/web",
      });
    },
  );

  test("leads an item without a config file to its repository's row", () => {
    expect(settingsTarget(blocked({ startBlocker: "missing_config" }))).toEqual(
      { productId: "product-a", repository: "acme/web" },
    );
  });

  test.each([
    ["an invalid config", "invalid_config"],
    ["an outside owner", "owner_outside"],
    ["a repository without push", "no_push"],
    ["an archived repository", "archived"],
  ] as const)(
    "leads an item blocked by %s to its repository's row",
    (_case, startBlocker) => {
      expect(settingsTarget(blocked({ startBlocker }))).toEqual({
        productId: "product-a",
        repository: "acme/web",
      });
    },
  );

  test.each([
    ["an extension repository that must not be used", "extension_denied"],
    ["an extension repository that cannot be synced", "extension_unavailable"],
    ["an extension repository with wrong contents", "extension_invalid"],
  ] as const)(
    "leads an item blocked by %s to the settings without a row",
    (_case, startBlocker) => {
      expect(settingsTarget(blocked({ startBlocker }))).toEqual({
        productId: "product-a",
        repository: null,
      });
    },
  );

  test("leads a todo item whose repository is missing to its repository's row", () => {
    expect(settingsTarget(blocked({ startBlocker: "not_found" }))).toEqual({
      productId: "product-a",
      repository: "acme/web",
    });
  });

  test("leads a paused item nowhere when the repository is missing", () => {
    // 別のリポジトリが実行の名前を取ったときも付く理由で、行は出さない。
    expect(
      settingsTarget(blocked({ status: "paused", startBlocker: "not_found" })),
    ).toBeNull();
  });

  test("leads a product without repositories to its settings without a row", () => {
    expect(
      settingsTarget(
        blocked({ startBlocker: "no_repository", repository: null }),
      ),
    ).toEqual({ productId: "product-a", repository: null });
  });

  test.each([
    ["a todo item that waits for the repository", "todo", "repository_busy"],
    [
      "a paused item that waits for the repository",
      "paused",
      "repository_busy",
    ],
    [
      "a todo item that waits for the pull request",
      "todo",
      "pull_request_busy",
    ],
    [
      "a paused item that waits for the pull request",
      "paused",
      "pull_request_busy",
    ],
  ] as const)(
    "leads nowhere for a wait that ends by itself (%s)",
    (_case, status, startBlocker) => {
      expect(settingsTarget(blocked({ status, startBlocker }))).toBeNull();
    },
  );

  test.each([
    ["no product", { startBlocker: "no_product", productId: null }],
    ["an unchosen repository", { startBlocker: "repository_not_chosen" }],
    ["no mark", { startBlocker: null }],
    ["no product for a mark", { productId: null }],
    ["a running item", { status: "running" }],
  ] as const)("leads nowhere (%s)", (_case, overrides) => {
    expect(settingsTarget(blocked(overrides))).toBeNull();
  });
});
