import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { groupWorkItems } from "@/client/features/work-items/lib/work-item-sections";

function item(id: string, status: WorkItemStatus) {
  return { id, status };
}

describe("groupWorkItems", () => {
  test("orders the sections by when a person needs to act", () => {
    const items = [
      item("done", "done"),
      item("todo", "todo"),
      item("running", "running"),
      item("in-review", "in_review"),
      item("failed", "failed"),
    ];

    const sections = groupWorkItems(items);

    expect(sections.map((section) => section.id)).toEqual([
      "failed",
      "in_review",
      "running",
      "todo",
      "finished",
    ]);
  });

  test("leaves out sections without items", () => {
    const items = [item("a", "todo"), item("b", "failed")];

    const sections = groupWorkItems(items);

    expect(sections.map((section) => section.id)).toEqual(["failed", "todo"]);
  });

  test("returns no sections for no items", () => {
    expect(groupWorkItems([])).toEqual([]);
  });

  test("keeps the list order inside a section", () => {
    const items = [
      item("c", "todo"),
      item("x", "running"),
      item("a", "todo"),
      item("b", "todo"),
    ];

    const sections = groupWorkItems(items);

    expect(sections[1]?.items.map(({ id }) => id)).toEqual(["c", "a", "b"]);
  });

  test("puts done and canceled items together in the finished section", () => {
    const items = [
      item("a", "canceled"),
      item("b", "done"),
      item("c", "canceled"),
    ];

    const sections = groupWorkItems(items);

    expect(sections).toEqual([{ id: "finished", items }]);
  });
});
