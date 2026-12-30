import { describe, expect, test } from "bun:test";

import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  PRODUCT_CHANGE_KEYS,
  REPOSITORY_CHANGE_KEYS,
  SETTING_CHANGE_ENTRIES,
  SETTING_CHANGE_SCOPES,
} from "@/server/domain/setting-change";
import {
  FACTORY_SETTING_LABELS,
  PRODUCT_CHANGE_LABELS,
  REPOSITORY_CHANGE_LABELS,
  SETTING_CHANGE_ENTRY_LABELS,
  SETTING_CHANGE_SCOPE_LABELS,
  settingChangeEntryText,
  settingChangeKeyText,
  settingChangeTargetText,
  settingValueText,
} from "@/shared/setting-change-text";

describe("the words for the history of the settings", () => {
  test("name every setting of the factory", () => {
    expect(Object.keys(FACTORY_SETTING_LABELS).toSorted()).toEqual(
      Object.keys(DEFAULT_FACTORY_SETTINGS).toSorted(),
    );
  });

  test("name every key of a product", () => {
    expect(Object.keys(PRODUCT_CHANGE_LABELS).toSorted()).toEqual(
      [...PRODUCT_CHANGE_KEYS].toSorted(),
    );
  });

  test("name every key of a repository", () => {
    expect(Object.keys(REPOSITORY_CHANGE_LABELS).toSorted()).toEqual(
      [...REPOSITORY_CHANGE_KEYS].toSorted(),
    );
  });

  test("name every scope", () => {
    expect(Object.keys(SETTING_CHANGE_SCOPE_LABELS).toSorted()).toEqual(
      [...SETTING_CHANGE_SCOPES].toSorted(),
    );
  });

  test("name every entry", () => {
    expect(Object.keys(SETTING_CHANGE_ENTRY_LABELS).toSorted()).toEqual(
      [...SETTING_CHANGE_ENTRIES].toSorted(),
    );
  });
});

describe("settingChangeKeyText", () => {
  test.each([
    ["a setting of the factory", "factory", "autoRun", "自動進行"],
    ["the commit signature", "factory", "commitSignature", "コミットの署名"],
    [
      "the audit of merged pull requests",
      "factory",
      "mergedAudit",
      "マージした PR の監査",
    ],
    ["the automatic update", "factory", "autoUpdate", "自動で更新する"],
    [
      "the interval of the automatic update",
      "factory",
      "autoUpdateIntervalHours",
      "自動の更新の間隔（時間、0は空けない）",
    ],
    ["a key of a product", "product", "name", "名前"],
    ["a key of a repository", "repository", "removed", "外す"],
    [
      "the same key of a product and of the factory",
      "product",
      "issueLabelPrefix",
      "ラベルの接頭辞",
    ],
    ["a key without a name", "product", "unknown", "unknown"],
  ] as const)("names %s", (_case, scope, key, expected) => {
    expect(settingChangeKeyText({ scope, key })).toBe(expected);
  });
});

describe("settingChangeTargetText", () => {
  test.each([
    ["the factory", "factory", null, "ファクトリー"],
    ["a product", "product", "Blog", "Blog（プロダクト）"],
    ["a repository", "repository", "acme/blog", "acme/blog（リポジトリ）"],
  ] as const)("names %s", (_case, scope, targetLabel, expected) => {
    expect(settingChangeTargetText({ scope, targetLabel })).toBe(expected);
  });
});

describe("settingChangeEntryText", () => {
  test.each([
    [
      "the API, which the screen and the terminal both use",
      "api",
      "API（画面か CLI）",
    ],
    ["the MCP entry", "mcp", "MCP"],
    ["the factory", "factory", "ファクトリー"],
  ] as const)("names %s", (_case, entry, expected) => {
    expect(settingChangeEntryText({ entry })).toBe(expected);
  });
});

describe("settingValueText", () => {
  test.each([
    ["nothing", null, "—"],
    ["a switch that is on", true, "有効"],
    ["a switch that is off", false, "無効"],
    ["a number", 2.5, "2.5"],
    ["a text", "others", "others"],
    [
      "an extension repository",
      { fullName: "acme/ext", githubId: "R_1" },
      "acme/ext",
    ],
    [
      "the product of a repository",
      { productId: "p", productName: "Blog" },
      "Blog",
    ],
    [
      "the destination of the audit items, with the name of the product",
      { productId: "p", productName: "ブログ", repository: "acme/api" },
      "ブログ / acme/api",
    ],
    [
      "the destination of the audit items, from before the name was added",
      { productId: "p", repository: "acme/api" },
      "acme/api",
    ],
    [
      "how a scheduled check runs",
      {
        name: "audit",
        command: "bun audit",
        enabled: "true",
        cadence: "daily",
        minuteOfDay: "540",
        passGhLogin: "false",
      },
      "audit: 有効、毎日 9:00、GitHub の認証情報を渡さない、コマンド bun audit",
    ],
    ["a pair that it does not know", { other: "x" }, '{"other":"x"}'],
  ])("writes %s", (_case, value, expected) => {
    expect(settingValueText(value)).toBe(expected);
  });
});
