import { describe, expect, test } from "bun:test";

import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import type { StartBlocks } from "@/server/application/start-blocks";

const ITEM = { id: "item-1", status: "todo", repository: null } as const;
const ISSUES = { items: [{ kind: "json" }], omitted: 0 } as const;

function blocks(reason: "missing_config" | "invalid_config" | null) {
  const mark: Pick<StartBlocks, "get"> = {
    get: () =>
      reason === "missing_config"
        ? { reason, repository: "acme/web" }
        : reason === "invalid_config"
          ? { reason, repository: "acme/web", issues: ISSUES }
          : undefined,
  };
  return mark;
}

describe("resolveWorkItemStart", () => {
  test("names the repository in use", () => {
    const result = resolveWorkItemStart(ITEM, ["acme/web"], blocks(null));

    expect(result.effectiveRepository).toBe("acme/web");
  });

  test("gives the missing config as the start blocker", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
    );

    expect(result.startBlocker).toBe("missing_config");
  });

  test("gives no config issues for a missing config", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("missing_config"),
    );

    expect(result.configIssues).toBeNull();
  });

  test("gives the config issues for an invalid config", () => {
    const result = resolveWorkItemStart(
      ITEM,
      ["acme/web"],
      blocks("invalid_config"),
    );

    expect(result.configIssues).toEqual(ISSUES);
  });

  test("gives no config issues when the mark does not stop the item", () => {
    const result = resolveWorkItemStart(
      { ...ITEM, status: "paused" },
      ["acme/web"],
      blocks("invalid_config"),
    );

    expect(result.configIssues).toBeNull();
  });
});
