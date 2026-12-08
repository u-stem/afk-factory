import { describe, expect, test } from "bun:test";

import {
  CONFIG_FIX_GUIDANCE,
  configFileUrl,
  recheckFailureMessage,
  repositoryBlockerGuidance,
  repositoryBlockerTitle,
  repositoryCheckedAtText,
  repositoryRecheckLabel,
} from "@/client/features/products/lib/repository-blocker-text";
import { code, plain, quotedLabel } from "@/client/lib/text-parts";

const CHECKED = "2026-12-05T00:05:00.000Z";
const ISSUES = { items: [], omitted: 0 };

describe("repositoryBlockerTitle", () => {
  test.each([
    [
      { kind: "access", reason: "not_found", checkedAt: CHECKED },
      "リポジトリが見つかりません",
    ],
    [
      { kind: "access", reason: "owner_outside", checkedAt: CHECKED },
      "リポジトリが、あなたか所属する組織の下にありません",
    ],
    [
      { kind: "access", reason: "no_push", checkedAt: CHECKED },
      "リポジトリに push できません",
    ],
    [
      { kind: "access", reason: "archived", checkedAt: CHECKED },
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
  test.each([
    [
      "not_found",
      "リポジトリが消えていないか、gh のログインで見えるかを確かめてから、",
    ],
    [
      "owner_outside",
      "gh のログインを、リポジトリの owner か、owner の組織のメンバーのユーザーにしてから、",
    ],
    [
      "no_push",
      "gh のログインのユーザーに、書き込みの権限（Write 以上）を付けてから、",
    ],
    ["archived", "アーカイブを解いてから、"],
  ] as const)(
    "tells how to fix the denial and names the button (%s)",
    (reason, lead) => {
      expect(
        repositoryBlockerGuidance({
          kind: "access",
          reason,
          checkedAt: CHECKED,
        }),
      ).toEqual([
        plain(lead),
        quotedLabel("確かめ直す"),
        plain("を押してください。"),
      ]);
    },
  );

  test("tells to fix the config file for one that does not fit the shape", () => {
    expect(
      repositoryBlockerGuidance({ kind: "invalid_config", issues: ISSUES }),
    ).toEqual(CONFIG_FIX_GUIDANCE);
  });
});

describe("CONFIG_FIX_GUIDANCE", () => {
  test("says the file is fixed in the repository", () => {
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

describe("repositoryCheckedAtText", () => {
  const NOW = new Date("2026-12-08T10:00:00.000Z");

  test("writes the date and the time of the check", () => {
    expect(repositoryCheckedAtText("2026-12-05T00:05:00.000Z", NOW)).toMatch(
      /^12月\d{1,2}日 \d{1,2}:\d{2} に確かめました$/,
    );
  });

  test("adds the year when the check was made in another year", () => {
    expect(repositoryCheckedAtText("2025-12-05T12:05:00.000Z", NOW)).toMatch(
      /^2025年12月5日 \d{1,2}:\d{2} に確かめました$/,
    );
  });
});

describe("configFileUrl", () => {
  test("points at the config file on the default branch", () => {
    expect(configFileUrl("acme/web")).toBe(
      "https://github.com/acme/web/blob/HEAD/.afk-factory/config.json",
    );
  });
});

describe("recheckFailureMessage", () => {
  test.each([
    [
      "rate limit",
      { ok: false, reason: "gh", code: "gh_rate_limited" },
      "GitHub への問い合わせの回数が上限に達しました。",
    ],
    [
      "no gh login",
      { ok: false, reason: "gh", code: "gh_unauthenticated" },
      "gh でログインできていません。gh auth login でログインしてから、もう一度お試しください。",
    ],
    [
      "network",
      { ok: false, reason: "network" },
      "サーバーに接続できませんでした。もう一度お試しください。",
    ],
  ] as const)(
    "describes why it could not check (%s)",
    (_case, failure, expected) => {
      expect(recheckFailureMessage(failure)).toBe(expected);
    },
  );
});
