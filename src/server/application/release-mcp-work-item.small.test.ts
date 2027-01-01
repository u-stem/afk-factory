import { describe, expect, test } from "bun:test";

import { createReleaseMcpWorkItem } from "@/server/application/release-mcp-work-item";
import type { ReleaseWorkItem } from "@/server/application/release-work-item";
import type { WorkItem, WorkItemSource } from "@/server/domain/work-item";

const NOW = new Date("2026-12-13T09:00:00.000Z");

function item(source: WorkItemSource): WorkItem {
  return {
    id: "item-a",
    source,
    number: 3,
    title: "Fix the cause",
    kind: "chore",
    description: "",
    productId: null,
    repository: null,
    status: "on_hold",
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

// タスクの追加元を決めて、解く呼び出しを残す。null なら、タスクがない。
function setUp(
  source: WorkItemSource | null,
  released: ReturnType<ReleaseWorkItem> = { ok: true },
  delegated = false,
) {
  const calls: string[] = [];
  const releaseMcpWorkItem = createReleaseMcpWorkItem({
    release: (id) => {
      calls.push(id);
      return released;
    },
    workItems: {
      findById: () => (source === null ? undefined : item(source)),
    },
    documentApprovalDelegated: () => delegated,
  });
  return { releaseMcpWorkItem, calls };
}

describe("createReleaseMcpWorkItem", () => {
  test.each([
    "ui",
    "mcp",
    "cli",
    "github_issue",
    "github_pull_request",
  ] as const)("releases an item that was added from %s", (source) => {
    const { releaseMcpWorkItem } = setUp(source);

    expect(releaseMcpWorkItem("item-a")).toEqual({ ok: true });
  });

  test("refuses a proposal of the factory", () => {
    const { releaseMcpWorkItem } = setUp("improvement");

    expect(releaseMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_releasable",
    });
  });

  test("releases a proposal of the factory while the approval is delegated", () => {
    const { releaseMcpWorkItem, calls } = setUp(
      "improvement",
      { ok: true },
      true,
    );

    releaseMcpWorkItem("item-a");

    expect(calls).toEqual(["item-a"]);
  });

  test("releases nothing when it refuses", () => {
    const { releaseMcpWorkItem, calls } = setUp("improvement");

    releaseMcpWorkItem("item-a");

    expect(calls).toEqual([]);
  });

  test("passes an item that is not there to the release", () => {
    const { releaseMcpWorkItem } = setUp(null, {
      ok: false,
      reason: "not_found",
    });

    expect(releaseMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("passes the answer of the release on when the item is not on hold", () => {
    const { releaseMcpWorkItem } = setUp("ui", {
      ok: false,
      reason: "not_releasable",
    });

    expect(releaseMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_releasable",
    });
  });
});
