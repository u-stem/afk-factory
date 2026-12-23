import { describe, expect, test } from "bun:test";

import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import { createStartBlocks } from "@/server/application/start-blocks";

const ITEM = { id: "item-1", status: "todo", repository: null } as const;
const ISSUES = { items: [{ kind: "json" }], omitted: 0 } as const;

const EXTENSION_ISSUES = {
  items: [{ file: "mcp.json", problem: "not_json" }],
  omitted: 0,
} as const;

function blocks(
  reason:
    | "missing_config"
    | "invalid_config"
    | "extension_unavailable"
    | "extension_invalid"
    | null,
  options: { readonly backlog?: boolean } = {},
) {
  const marks = createStartBlocks();
  if (reason === "missing_config") {
    marks.set(ITEM.id, { reason, repository: "acme/web" });
  } else if (reason === "extension_unavailable") {
    marks.set(ITEM.id, { reason, githubId: "X_kit" });
  } else if (reason === "invalid_config") {
    marks.set(ITEM.id, { reason, repository: "acme/web", issues: ISSUES });
  } else if (reason === "extension_invalid") {
    marks.set(ITEM.id, {
      reason,
      githubId: "X_kit",
      issues: EXTENSION_ISSUES,
    });
  }
  if (options.backlog === true) marks.setWait(ITEM.id, "investigation_backlog");
  return marks;
}

const NOW = new Date("2026-12-22T00:00:00Z");

describe("resolveWorkItemStart", () => {
  test("gives the limit of reported investigations before another mark", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("extension_invalid", { backlog: true }),
      NOW,
    );

    expect(result.startBlocker).toBe("investigation_backlog");
  });

  test("gives no extension issues while the limit of reported investigations is given", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("extension_invalid", { backlog: true }),
      NOW,
    );

    expect(result.extensionIssues).toBeNull();
  });

  test("gives the other mark again once the limit mark is gone", () => {
    const marks = blocks("extension_invalid", { backlog: true });
    marks.clearWait(ITEM.id);

    const result = resolveWorkItemStart(ITEM, ["acme/web"], marks, NOW);

    expect(result.startBlocker).toBe("extension_invalid");
  });

  test("names the repository in use", () => {
    const result = resolveWorkItemStart(ITEM, ["acme/web"], blocks(null), NOW);

    expect(result.effectiveRepository).toBe("acme/web");
  });

  test("gives the missing config as the start blocker", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
      NOW,
    );

    expect(result.startBlocker).toBe("missing_config");
  });

  test("gives no config issues for a missing config", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
      NOW,
    );

    expect(result.configIssues).toBeNull();
  });

  test("gives the config issues for an invalid config", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("invalid_config"),
      NOW,
    );

    expect(result.configIssues).toEqual(ISSUES);
  });

  test("gives no config issues when the mark does not stop the item", () => {
    const result = resolveWorkItemStart(
      { ...ITEM, status: "paused" },
      ["acme/web"],
      blocks("invalid_config"),
      NOW,
    );

    expect(result.configIssues).toBeNull();
  });

  test("gives the invalid extension as the start blocker", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("extension_invalid"),
      NOW,
    );

    expect(result.startBlocker).toBe("extension_invalid");
  });

  test("gives the extension issues for an invalid extension", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("extension_invalid"),
      NOW,
    );

    expect(result.extensionIssues).toEqual(EXTENSION_ISSUES);
  });

  test("gives no extension issues for an extension that cannot be synced", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("extension_unavailable"),
      NOW,
    );

    expect([result.startBlocker, result.extensionIssues]).toEqual([
      "extension_unavailable",
      null,
    ]);
  });

  test("gives no extension issues when the mark does not stop the item", () => {
    const result = resolveWorkItemStart(
      { ...ITEM, status: "paused" },
      ["acme/web"],
      blocks("extension_invalid"),
      NOW,
    );

    expect(result.extensionIssues).toBeNull();
  });

  test("gives no extension issues for a config mark", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("invalid_config"),
      NOW,
    );

    expect(result.extensionIssues).toBeNull();
  });

  test.each([
    ["before", 1, "scheduled"],
    ["at", 0, null],
  ] as const)(
    "waits for the start time (%s the time)",
    (_case, aheadMs, expected) => {
      const result = resolveWorkItemStart(
        { ...ITEM, startAfter: new Date(NOW.getTime() + aheadMs) },
        ["acme/web"],
        createStartBlocks(),
        NOW,
      );

      expect(result.startBlocker).toBe(expected);
    },
  );
});
