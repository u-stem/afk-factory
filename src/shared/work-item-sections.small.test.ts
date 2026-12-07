import { describe, expect, test } from "bun:test";

import type { WorkItemStatus } from "@/shared/api-types";
import {
  groupWorkItems,
  isFinished,
  sectionNote,
} from "@/shared/work-item-sections";

function item(id: string, status: WorkItemStatus) {
  return { id, status };
}

describe("groupWorkItems", () => {
  test("orders the sections by when a person needs to act", () => {
    const items = [
      item("on-hold", "on_hold"),
      item("todo", "todo"),
      item("running", "running"),
      item("paused", "paused"),
      item("in-review", "in_review"),
      item("failed", "failed"),
    ];

    const sections = groupWorkItems(items);

    expect(sections.map((section) => section.id)).toEqual([
      "failed",
      "in_review",
      "paused",
      "running",
      "todo",
      "on_hold",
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

  test.each(["done", "canceled"] as const)(
    "leaves a finished item out of every section (%s)",
    (status) => {
      const items = [item("a", status), item("b", "todo")];

      const sections = groupWorkItems(items);

      expect(sections).toEqual([{ id: "todo", items: [item("b", "todo")] }]);
    },
  );
});

describe("isFinished", () => {
  test.each([
    ["done", true],
    ["canceled", true],
    ["todo", false],
    ["running", false],
    ["paused", false],
    ["in_review", false],
    ["failed", false],
  ] as const)("tells a finished status (%s)", (status, expected) => {
    expect(isFinished(status)).toBe(expected);
  });
});

describe("sectionNote", () => {
  test("says the waiting items start from the top while auto-run is on", () => {
    expect(sectionNote("todo", true)).toBe("上から順に着手します");
  });

  test("says nothing will start while auto-run is off", () => {
    expect(sectionNote("todo", false)).toBe(
      "自動進行が切れているため、着手されません",
    );
  });

  test("keeps the usual waiting note while the factory state is unknown", () => {
    expect(sectionNote("todo", undefined)).toBe("上から順に着手します");
  });

  test.each([true, false, undefined])(
    "says held items never start whatever auto-run is (%s)",
    (autoRun) => {
      expect(sectionNote("on_hold", autoRun)).toBe("着手されません");
    },
  );

  test("adds no note to a section without one", () => {
    expect(sectionNote("failed", false)).toBeUndefined();
  });
});
