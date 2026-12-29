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
    expect(extensionBlockerTitle({ kind: "unavailable", cause: "sync" })).toBe(
      "拡張リポジトリを取り込めません",
    );
  });

  test("says that the repository has no commit", () => {
    expect(extensionBlockerTitle({ kind: "unavailable", cause: "empty" })).toBe(
      "拡張リポジトリにコミットがありません",
    );
  });

  test.each([
    ["not_found", "拡張リポジトリが見つかりません"],
    ["owner_outside", "拡張リポジトリの所有者が変わりました"],
    ["no_push", "拡張リポジトリに push する権限がありません"],
    ["archived", "拡張リポジトリがアーカイブされています"],
  ] as const)("says why GitHub denied it for %s", (cause, title) => {
    expect(extensionBlockerTitle({ kind: "unavailable", cause })).toBe(title);
  });

  test("says that the contents are not valid", () => {
    expect(extensionBlockerTitle(INVALID)).toBe(
      "拡張リポジトリの中身が正しくありません",
    );
  });
});

describe("extensionBlockerGuidance", () => {
  test("tells to check that the repository is there and visible", () => {
    expect(
      extensionBlockerGuidance({ kind: "unavailable", cause: "sync" }),
    ).toEqual([
      plain(
        "拡張リポジトリが削除されていないか、gh のログインで見えるかを確認してから、",
      ),
      quotedLabel("再確認"),
      plain("を押してください。"),
    ]);
  });

  test("tells to add a first commit to an empty repository", () => {
    expect(
      extensionBlockerGuidance({ kind: "unavailable", cause: "empty" }),
    ).toEqual([
      plain(
        "拡張リポジトリに最初のコミットを追加して、既定のブランチに入れてから、",
      ),
      quotedLabel("再確認"),
      plain("を押してください。"),
    ]);
  });

  test.each([
    ["not_found"],
    ["owner_outside"],
    ["no_push"],
    ["archived"],
  ] as const)(
    "offers to link another repository when GitHub denied it for %s",
    (cause) => {
      const parts = extensionBlockerGuidance({ kind: "unavailable", cause });

      expect(parts.at(-1)).toEqual(
        plain("を押すか、別のリポジトリを設定してください。"),
      );
    },
  );

  test("tells to fix the files above and put them on the default branch", () => {
    expect(extensionBlockerGuidance(INVALID)).toEqual([
      plain(
        "拡張リポジトリの上のファイルを直して、既定のブランチに入れてから、",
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
