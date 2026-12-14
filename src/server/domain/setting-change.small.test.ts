import { describe, expect, test } from "bun:test";

import {
  isReadableSettingChange,
  isSettingChangeEntry,
  isSettingChangeScope,
  SETTING_CHANGE_ENTRIES,
  SETTING_CHANGE_SCOPES,
  settingChangeActor,
  type SettingChangeEntry,
} from "@/server/domain/setting-change";

describe("settingChangeActor", () => {
  test.each<[SettingChangeEntry, "human" | "factory"]>([
    ["api", "human"],
    ["mcp", "human"],
    ["factory", "factory"],
  ])("decides who changed from the entry (%s)", (entry, actor) => {
    expect(settingChangeActor(entry)).toBe(actor);
  });
});

describe("isReadableSettingChange", () => {
  test("accepts a row that was read", () => {
    expect(
      isReadableSettingChange({
        id: 1,
        scope: "factory",
        targetId: null,
        targetLabel: null,
        key: "autoRun",
        before: false,
        after: true,
        changedAt: new Date("2026-12-10T01:00:00.000Z"),
        actor: "human",
        entry: "api",
      }),
    ).toBe(true);
  });

  test("rejects a row that could not be read", () => {
    expect(isReadableSettingChange({ id: 1, unreadable: "scope" })).toBe(false);
  });
});

describe("isSettingChangeScope", () => {
  test.each(SETTING_CHANGE_SCOPES)("accepts %s", (scope) => {
    expect(isSettingChangeScope(scope)).toBe(true);
  });

  test("rejects a value that is not a scope", () => {
    expect(isSettingChangeScope("run")).toBe(false);
  });
});

describe("isSettingChangeEntry", () => {
  test.each(SETTING_CHANGE_ENTRIES)("accepts %s", (entry) => {
    expect(isSettingChangeEntry(entry)).toBe(true);
  });

  test("rejects an entry that the server cannot tell apart", () => {
    expect(isSettingChangeEntry("cli")).toBe(false);
  });
});
