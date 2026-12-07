import { describe, expect, test } from "bun:test";

import type { ItemPreparation } from "@/shared/api-types";
import {
  itemPreparationText,
  preparationDoneText,
  preparationReviewText,
} from "@/shared/preparation-text";

describe("preparationDoneText", () => {
  test("puts the pull request number in the link", () => {
    expect(preparationDoneText(12)).toEqual({
      before: "設定の ",
      link: "PR #12",
      after: " がマージされました",
    });
  });
});

describe("preparationReviewText", () => {
  test("puts the pull request number in the link", () => {
    expect(preparationReviewText(12)).toEqual({
      before: "設定の ",
      link: "PR #12",
      after: " の確認を待っています",
    });
  });
});

describe("itemPreparationText", () => {
  test.each<[string, ItemPreparation, string]>([
    ["drafting", { kind: "drafting", queued: false }, "設定の案を作っています"],
    [
      "queued",
      { kind: "drafting", queued: true },
      "設定の案を作る順番を待っています",
    ],
    [
      "verify queued",
      { kind: "verify_queued" },
      "設定の案を確かめる順番を待っています",
    ],
    ["verifying", { kind: "verifying" }, "設定のコマンドを流しています"],
    [
      "in review",
      { kind: "in_review", prNumber: 12 },
      "設定の PR #12 の確認を待っています",
    ],
    ["dismissed", { kind: "dismissed" }, "設定の案をやめました"],
    ["failed", { kind: "failed" }, "設定の案を作れませんでした"],
    [
      "config missing",
      { kind: "config_missing" },
      "設定のファイルがありません",
    ],
  ])("says the same as the settings row (%s)", (_case, preparation, text) => {
    expect(itemPreparationText(preparation)).toBe(text);
  });
});
