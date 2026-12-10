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

// 項目の状態を決めて、消す呼び出しを残す。null なら、項目がない。
function setUp(
  status: WorkItemStatus | null,
  deleted: ReturnType<DeleteWorkItem> = { ok: true },
) {
  const calls: string[] = [];
  const deleteMcpWorkItem = createDeleteMcpWorkItem({
    delete: (id) => {
      calls.push(id);
      return deleted;
    },
    workItems: {
      findById: () => (status === null ? undefined : item(status)),
    },
  });
  return { deleteMcpWorkItem, calls };
}

describe("createDeleteMcpWorkItem", () => {
  test("deletes an item that is not waiting for its result to be read", () => {
    const { deleteMcpWorkItem } = setUp("todo");

    expect(deleteMcpWorkItem("item-a")).toEqual({ ok: true });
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
