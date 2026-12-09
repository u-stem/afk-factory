import { describe, expect, test } from "bun:test";

import { extensionBlocker } from "@/server/application/extension-blocker";

const SHA = "a".repeat(40);
const ISSUES = {
  items: [{ file: "mcp.json", problem: "not_json" }],
  omitted: 0,
} as const;

describe("extensionBlocker", () => {
  test("is nothing before the first check", () => {
    expect(extensionBlocker(undefined)).toBeNull();
  });

  test("tells that the repository cannot be synced", () => {
    expect(extensionBlocker({ kind: "unsynced" })).toEqual({
      kind: "unavailable",
    });
  });

  test("tells where the contents are wrong", () => {
    expect(
      extensionBlocker({
        kind: "checked",
        sha: SHA,
        verdict: { kind: "invalid", issues: ISSUES },
      }),
    ).toEqual({ kind: "invalid", issues: ISSUES });
  });

  test("is nothing for valid contents", () => {
    expect(
      extensionBlocker({
        kind: "checked",
        sha: SHA,
        verdict: { kind: "valid" },
      }),
    ).toBeNull();
  });
});
