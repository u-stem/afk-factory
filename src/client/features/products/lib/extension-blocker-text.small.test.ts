import { describe, expect, test } from "bun:test";

import {
  extensionBlockerGuidance,
  extensionBlockerTitle,
  extensionRecheckLabel,
} from "@/client/features/products/lib/extension-blocker-text";
import { plain, quotedLabel } from "@/client/lib/text-parts";

const INVALID = {
  kind: "invalid",
  issues: { items: [], omitted: 0 },
} as const;

describe("extensionBlockerTitle", () => {
  test("says that the repository cannot be synced", () => {
    expect(extensionBlockerTitle({ kind: "unavailable" })).toBe(
      "拡張リポジトリを取り込めません",
    );
  });

  test("says that the contents are not valid", () => {
    expect(extensionBlockerTitle(INVALID)).toBe(
      "拡張リポジトリの中身が正しくありません",
    );
  });
});

describe("extensionBlockerGuidance", () => {
  test("tells to check that the repository is there and visible", () => {
    expect(extensionBlockerGuidance({ kind: "unavailable" })).toEqual([
      plain(
        "拡張リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
      ),
      quotedLabel("再確認"),
      plain("を押してください。"),
    ]);
  });

  test("tells to fix the files above and put them on the default branch", () => {
    expect(extensionBlockerGuidance(INVALID)).toEqual([
      plain(
        "拡張リポジトリの、上のファイルを直して、既定のブランチに入れてから、",
      ),
      quotedLabel("再確認"),
      plain("を押してください。"),
    ]);
  });
});

describe("extensionRecheckLabel", () => {
  test("names the repository", () => {
    expect(extensionRecheckLabel("acme/blog-kit")).toBe(
      "acme/blog-kit の拡張リポジトリを再確認",
    );
  });
});
