import { describe, expect, test } from "bun:test";

import { createAddMcpWorkItem } from "@/server/application/add-mcp-work-item";
import type { AddWorkItem } from "@/server/application/add-work-item";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import {
  MCP_OPEN_ITEM_LIMIT,
  type WorkItemSource,
} from "@/server/domain/work-item";

const INPUT = {
  title: "Add it",
  kind: "bug",
  description: "",
  productId: null,
  repository: null,
};

type Deps = Parameters<typeof createAddMcpWorkItem>[0];

// 入口ごとの、終わっていないタスクの数を決めて、足した呼び出しを残す。
function setUp(
  open: number,
  added: AddWorkItem = () => ({ ok: true, value: { id: "id-1" } }),
  stored: ReturnType<Deps["workItems"]["findById"]> | null = {
    number: 7,
    status: "todo",
  },
  limit = MCP_OPEN_ITEM_LIMIT,
) {
  const calls: unknown[][] = [];
  const asked: WorkItemSource[] = [];
  const addMcpWorkItem = createAddMcpWorkItem({
    add: (input, entry) => {
      calls.push([input, entry]);
      return added(input, entry);
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, mcpOpenItemLimit: limit }),
    },
    workItems: {
      countUnfinishedBySource: (source) => {
        asked.push(source);
        return open;
      },
      findById: () => stored ?? undefined,
    },
  });
  return { addMcpWorkItem, calls, asked };
}

describe("createAddMcpWorkItem", () => {
  test("adds the item as one from MCP", () => {
    const { addMcpWorkItem, calls } = setUp(0);

    addMcpWorkItem(INPUT, "todo");

    expect(calls).toEqual([[INPUT, { source: "mcp", status: "todo" }]]);
  });

  test("adds the item on hold when asked", () => {
    const { addMcpWorkItem, calls } = setUp(0);

    addMcpWorkItem(INPUT, "on_hold");

    expect(calls).toEqual([[INPUT, { source: "mcp", status: "on_hold" }]]);
  });

  test("returns the id, the number and the status of the added item", () => {
    const { addMcpWorkItem } = setUp(0);

    expect(addMcpWorkItem(INPUT, "todo")).toEqual({
      ok: true,
      value: { id: "id-1", number: 7, status: "todo" },
    });
  });

  test("throws when the item that was just added cannot be read", () => {
    const { addMcpWorkItem } = setUp(0, undefined, null);

    expect(() => addMcpWorkItem(INPUT, "todo")).toThrow(
      "The added work item id-1 cannot be read",
    );
  });

  test("returns the errors of the rules", () => {
    const { addMcpWorkItem } = setUp(0, () => ({
      ok: false,
      errors: [{ field: "title", code: "required" }],
    }));

    expect(addMcpWorkItem(INPUT, "todo")).toEqual({
      ok: false,
      errors: [{ field: "title", code: "required" }],
    });
  });

  test("counts only the items of MCP", () => {
    const { addMcpWorkItem, asked } = setUp(0);

    addMcpWorkItem(INPUT, "todo");

    expect(asked).toEqual(["mcp"]);
  });

  test("adds the last item below the limit", () => {
    const { addMcpWorkItem } = setUp(MCP_OPEN_ITEM_LIMIT - 1);

    expect(addMcpWorkItem(INPUT, "todo").ok).toBe(true);
  });

  test.each([MCP_OPEN_ITEM_LIMIT, MCP_OPEN_ITEM_LIMIT + 5])(
    "refuses an item when %s are open",
    (open) => {
      const { addMcpWorkItem } = setUp(open);

      expect(addMcpWorkItem(INPUT, "todo")).toEqual({
        ok: false,
        reason: "too_many_open_items",
        limit: MCP_OPEN_ITEM_LIMIT,
      });
    },
  );

  test("refuses an item when more are open than a limit that was lowered", () => {
    const { addMcpWorkItem } = setUp(5, undefined, undefined, 2);

    expect(addMcpWorkItem(INPUT, "todo")).toEqual({
      ok: false,
      reason: "too_many_open_items",
      limit: 2,
    });
  });

  test("adds an item past the default when the limit was raised", () => {
    const { addMcpWorkItem } = setUp(
      MCP_OPEN_ITEM_LIMIT,
      undefined,
      undefined,
      MCP_OPEN_ITEM_LIMIT + 1,
    );

    expect(addMcpWorkItem(INPUT, "todo").ok).toBe(true);
  });

  test("adds nothing when the limit is reached", () => {
    const { addMcpWorkItem, calls } = setUp(MCP_OPEN_ITEM_LIMIT);

    addMcpWorkItem(INPUT, "todo");

    expect(calls).toEqual([]);
  });

  test("keeps the limit at 20", () => {
    expect(MCP_OPEN_ITEM_LIMIT).toBe(20);
  });
});
