import { describe, expect, test } from "bun:test";

import {
  settingsTarget,
  type SettingsTargetItem,
} from "@/client/features/work-items/lib/settings-link";

// 設定の画面で解く、着手できない項目。テストごとに、見たい欄だけを上書きする。
function blocked(overrides: Partial<SettingsTargetItem> = {}) {
  return {
    status: "todo",
    startBlocker: "ci_exposure",
    preparation: null,
    productId: "product-a",
    repository: "acme/web",
    run: null,
    ...overrides,
  } satisfies SettingsTargetItem;
}

describe("settingsTarget", () => {
  test.each([["todo"], ["paused"]] as const)(
    "leads a CI-marked item to its repository's row (%s)",
    (status) => {
      expect(settingsTarget(blocked({ status }))).toEqual({
        productId: "product-a",
        repository: "acme/web",
      });
    },
  );

  test("leads a todo item whose config draft awaits approval to its repository's row", () => {
    expect(
      settingsTarget(blocked({ startBlocker: "config_awaiting_approval" })),
    ).toEqual({ productId: "product-a", repository: "acme/web" });
  });

  test("does not lead a setup item waiting for the approval of its draft anywhere", () => {
    expect(
      settingsTarget(
        blocked({
          status: "paused",
          startBlocker: null,
          run: { pauseReason: "draft_approval", resumeRequested: false },
        }),
      ),
    ).toBeNull();
  });

  test.each([
    ["drafting", { kind: "drafting", queued: false }],
    ["queued", { kind: "drafting", queued: true }],
    ["verify queued", { kind: "verify_queued" }],
    ["verifying", { kind: "verifying" }],
    ["in review", { kind: "in_review", prNumber: 12 }],
    ["dismissed", { kind: "dismissed" }],
    ["failed", { kind: "failed" }],
    ["config missing", { kind: "config_missing" }],
  ] as const)(
    "leads a missing config with a preparation to its repository's row (%s)",
    (_case, preparation) => {
      expect(
        settingsTarget(
          blocked({ startBlocker: "missing_config", preparation }),
        ),
      ).toEqual({ productId: "product-a", repository: "acme/web" });
    },
  );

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
    [
      "a missing config nobody has tried to fill",
      { startBlocker: "missing_config" },
    ],
    ["no product", { startBlocker: "no_product", productId: null }],
    ["an unchosen repository", { startBlocker: "repository_not_chosen" }],
    ["no mark", { startBlocker: null }],
    ["no product for a CI mark", { productId: null }],
    ["a running item", { status: "running" }],
  ] as const)("leads nowhere (%s)", (_case, overrides) => {
    expect(settingsTarget(blocked(overrides))).toBeNull();
  });

  test("leads a pause by the CI exposure check to its repository's row", () => {
    expect(
      settingsTarget(
        blocked({
          status: "paused",
          startBlocker: null,
          run: { pauseReason: "ci_exposure", resumeRequested: false },
        }),
      ),
    ).toEqual({ productId: "product-a", repository: "acme/web" });
  });

  test.each([
    [
      "another mark first",
      {
        startBlocker: "repository_not_chosen",
        run: { pauseReason: "ci_exposure", resumeRequested: false },
      },
    ],
    [
      "held CI files",
      {
        startBlocker: null,
        run: { pauseReason: "ci_files_changed", resumeRequested: false },
      },
    ],
    [
      "a requested resume",
      {
        startBlocker: null,
        run: { pauseReason: "ci_exposure", resumeRequested: true },
      },
    ],
  ] as const)("leads a CI pause nowhere (%s)", (_case, overrides) => {
    expect(
      settingsTarget(blocked({ status: "paused", ...overrides })),
    ).toBeNull();
  });
});
