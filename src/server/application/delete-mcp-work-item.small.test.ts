import { describe, expect, test } from "bun:test";

import { createDeleteMcpWorkItem } from "@/server/application/delete-mcp-work-item";
import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-10T09:00:00.000Z");

function item(status: WorkItemStatus): WorkItem {
  return {
    id: "item-a",
    source: "mcp",
    number: 3,
    title: "Why is it slow",
    kind: "investigation",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

// タスクの状態を決めて、消す呼び出しを残す。null なら、タスクがない。
// `parentId` を渡すと、タスクは、その親から分けたサブタスクである。
function setUp(
  status: WorkItemStatus | null,
  deleted: ReturnType<DeleteWorkItem> = { ok: true },
  parentId?: string,
) {
  const calls: string[] = [];
  const deleteMcpWorkItem = createDeleteMcpWorkItem({
    delete: (id, entry) => {
      calls.push(`${id} from ${entry}`);
      return deleted;
    },
    workItems: {
      findById: () => (status === null ? undefined : item(status)),
    },
    splits: { findParentOf: () => parentId },
  });
  return { deleteMcpWorkItem, calls };
}

describe("createDeleteMcpWorkItem", () => {
  test("deletes an item that is not waiting for its result to be read", () => {
    const { deleteMcpWorkItem } = setUp("todo");

    expect(deleteMcpWorkItem("item-a")).toEqual({ ok: true });
  });

  test("tells the use case that the entry is MCP", () => {
    const { deleteMcpWorkItem, calls } = setUp("todo");

    deleteMcpWorkItem("item-a");

    expect(calls).toEqual(["item-a from mcp"]);
  });

  test("refuses an investigation whose result waits to be read", () => {
    const { deleteMcpWorkItem } = setUp("reported");

    expect(deleteMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_deletable",
    });
  });

  test("refuses an item that waits for input", () => {
    const { deleteMcpWorkItem } = setUp("awaiting_input");

    expect(deleteMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_deletable",
    });
  });

  test("deletes nothing for an item that waits for input", () => {
    const { deleteMcpWorkItem, calls } = setUp("awaiting_input");

    deleteMcpWorkItem("item-a");

    expect(calls).toEqual([]);
  });

  test("deletes nothing when it refuses", () => {
    const { deleteMcpWorkItem, calls } = setUp("reported");

    deleteMcpWorkItem("item-a");

    expect(calls).toEqual([]);
  });

  test("refuses a parent that waits for its children, and deletes nothing", () => {
    const { deleteMcpWorkItem, calls } = setUp("awaiting_children");

    expect(deleteMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "split_not_deletable",
    });
    expect(calls).toEqual([]);
  });

  test.each(["todo", "done", "canceled"] as const)(
    "refuses a child of a split in the status %s, and deletes nothing",
    (status) => {
      const { deleteMcpWorkItem, calls } = setUp(
        status,
        { ok: true },
        "parent",
      );

      expect(deleteMcpWorkItem("item-a")).toEqual({
        ok: false,
        reason: "split_not_deletable",
      });
      expect(calls).toEqual([]);
    },
  );

  test("passes the answer of the use case for a child that is already gone", () => {
    const { deleteMcpWorkItem } = setUp(
      null,
      { ok: false, reason: "not_found" },
      "parent",
    );

    expect(deleteMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("passes the answer of the use case when the item is missing", () => {
    const { deleteMcpWorkItem } = setUp(null, {
      ok: false,
      reason: "not_found",
    });

    expect(deleteMcpWorkItem("item-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
