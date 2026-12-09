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
    expect(extensionBlocker({ kind: "unsynced", empty: false })).toEqual({
      kind: "unavailable",
      cause: "sync",
    });
  });

  test("tells that the repository has no commit", () => {
    expect(extensionBlocker({ kind: "unsynced", empty: true })).toEqual({
      kind: "unavailable",
      cause: "empty",
    });
  });

  test.each(["not_found", "owner_outside", "no_push", "archived"] as const)(
    "tells that GitHub denied the repository for %s",
    (reason) => {
      expect(extensionBlocker({ kind: "denied", reason })).toEqual({
        kind: "unavailable",
        cause: reason,
      });
    },
  );

  test("tells where the contents are wrong", () => {
    expect(
      extensionBlocker({
        kind: "checked",
        fullName: "acme/kit",
        sha: SHA,
        verdict: { kind: "invalid", issues: ISSUES },
      }),
    ).toEqual({ kind: "invalid", issues: ISSUES });
  });

  test("is nothing for valid contents", () => {
    expect(
      extensionBlocker({
        kind: "checked",
        fullName: "acme/kit",
        sha: SHA,
        verdict: { kind: "valid" },
      }),
    ).toBeNull();
  });
});
