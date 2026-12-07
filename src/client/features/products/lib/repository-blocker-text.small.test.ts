import { describe, expect, test } from "bun:test";

import { accessGuidance } from "@/client/features/products/lib/preparation-text";
import {
  CONFIG_FIX_GUIDANCE,
  configFileUrl,
  repositoryBlockerGuidance,
  repositoryBlockerTitle,
  repositoryRecheckLabel,
} from "@/client/features/products/lib/repository-blocker-text";
import { code, plain, quotedLabel } from "@/client/lib/text-parts";

const ISSUES = { items: [], omitted: 0 };

describe("repositoryBlockerTitle", () => {
  test.each([
    [{ kind: "access", reason: "not_found" }, "リポジトリが見つかりません"],
    [
      { kind: "access", reason: "owner_outside" },
      "リポジトリが、あなたか所属する組織の下にありません",
    ],
    [{ kind: "access", reason: "no_push" }, "リポジトリに push できません"],
    [
      { kind: "access", reason: "archived" },
      "リポジトリがアーカイブされています",
    ],
    [
      { kind: "invalid_config", issues: ISSUES },
      ".afk-factory/config.json の形が正しくありません",
    ],
  ] as const)(
    "says what is wrong with the repository (%o)",
    (blocker, title) => {
      expect(repositoryBlockerTitle(blocker)).toBe(title);
    },
  );
});

describe("repositoryBlockerGuidance", () => {
  test.each(["not_found", "owner_outside", "no_push", "archived"] as const)(
    "uses the guidance of the denial and names the button (%s)",
    (reason) => {
      expect(repositoryBlockerGuidance({ kind: "access", reason })).toEqual(
        accessGuidance(reason, quotedLabel("確かめ直す")),
      );
    },
  );

  test("tells to fix the config file for one that does not fit the shape", () => {
    expect(
      repositoryBlockerGuidance({ kind: "invalid_config", issues: ISSUES }),
    ).toEqual(CONFIG_FIX_GUIDANCE);
  });
});

describe("CONFIG_FIX_GUIDANCE", () => {
  test("says the file is fixed in the repository, not drafted again", () => {
    expect(CONFIG_FIX_GUIDANCE).toEqual([
      plain("リポジトリの "),
      code(".afk-factory/config.json"),
      plain(" を直して、既定のブランチに入れてから、"),
      quotedLabel("確かめ直す"),
      plain("を押してください。"),
    ]);
  });
});

describe("repositoryRecheckLabel", () => {
  test.each([
    ["access", "acme/web のリポジトリを確かめ直す"],
    ["invalid_config", "acme/web の設定のファイルを確かめ直す"],
  ] as const)("names the repository for screen readers (%s)", (kind, label) => {
    expect(repositoryRecheckLabel("acme/web", kind)).toBe(label);
  });
});

describe("configFileUrl", () => {
  test("points at the config file on the default branch", () => {
    expect(configFileUrl("acme/web")).toBe(
      "https://github.com/acme/web/blob/HEAD/.afk-factory/config.json",
    );
  });
});
