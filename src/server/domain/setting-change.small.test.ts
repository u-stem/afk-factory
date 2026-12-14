import { describe, expect, test } from "bun:test";

import {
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
