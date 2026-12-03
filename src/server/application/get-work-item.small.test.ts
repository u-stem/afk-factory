import { describe, expect, test } from "bun:test";

import { createGetWorkItem } from "@/server/application/get-work-item";

const ITEM = {
  id: "id-1",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  description: "",
  productId: null,
  status: "todo",
  position: 0,
  effectiveProductId: null,
  createdAt: new Date("2026-12-01T09:00:00.000Z"),
  updatedAt: new Date("2026-12-01T10:30:00.000Z"),
} as const;

describe("createGetWorkItem", () => {
  test("returns the item with the id", () => {
    const getWorkItem = createGetWorkItem({
      repository: {
        add: () => {},
        list: () => [],
        findById: (id) => (id === ITEM.id ? ITEM : undefined),
        update: () => {},
        markDeleted: () => false,
        restore: () => false,
        purgeDeletedBefore: () => 0,
        move: () => "moved",
      },
    });

    const result = getWorkItem("id-1");

    expect(result).toEqual(ITEM);
  });
});
