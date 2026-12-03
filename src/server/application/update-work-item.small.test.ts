import { describe, expect, test } from "bun:test";

import type {
  WorkItemRepository,
  WorkItemUpdate,
} from "@/server/application/ports/work-item-repository";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import type { Product } from "@/server/domain/product";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [],
  workItemCount: 0,
};

const ITEM: WorkItem = {
  id: "item-a",
  number: 1,
  title: "Old title",
  kind: "feature",
  description: "Old body",
  productId: null,
  effectiveProductId: null,
  status: "todo",
  position: 0,
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
};

// 1件だけを持つ保存先と、読んだ回数を数える Clock で組み立てる。
// 項目がない保存先は `null` で表す。`undefined` を渡すと既定値の ITEM になってしまうため。
function setUp(stored: WorkItem | null = ITEM) {
  const updates: { id: string; values: WorkItemUpdate }[] = [];
  let lookups = 0;
  let readings = 0;
  const repository: WorkItemRepository = {
    add: () => {},
    list: () => [],
    findById: () => {
      lookups += 1;
      return stored ?? undefined;
    },
    update: (id, values) => {
      updates.push({ id, values });
    },
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
  };
  const updateWorkItem = createUpdateWorkItem({
    repository,
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    clock: {
      now: () => {
        readings += 1;
        return NOW;
      },
    },
  });
  return {
    updateWorkItem,
    updates,
    lookups: () => lookups,
    readings: () => readings,
  };
}

describe("createUpdateWorkItem", () => {
  test("returns ok after a change", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { title: "New title" })).toEqual({
      ok: true,
    });
  });

  test("writes the changed values with the time from the clock", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { title: "  New title " });

    expect(updates).toEqual([
      {
        id: "item-a",
        values: {
          title: "New title",
          kind: "feature",
          description: "Old body",
          productId: null,
          updatedAt: NOW,
        },
      },
    ]);
  });

  test("writes the sent product", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { productId: "product-a" });

    expect(updates.map((update) => update.values.productId)).toEqual([
      "product-a",
    ]);
  });

  test("rejects a product that is gone", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { productId: "product-x" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("makes an item of a deleted product undecided", () => {
    const { updateWorkItem, updates } = setUp({
      ...ITEM,
      productId: "product-gone",
    });

    updateWorkItem("item-a", { productId: null });

    expect(updates.map((update) => update.values.productId)).toEqual([null]);
  });

  test("writes nothing when the values stay the same", () => {
    const { updateWorkItem, updates } = setUp();

    updateWorkItem("item-a", { title: " Old title " });

    expect(updates).toEqual([]);
  });

  test("returns ok when the values stay the same", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { kind: "feature" })).toEqual({
      ok: true,
    });
  });

  test("reports a missing item", () => {
    const { updateWorkItem } = setUp(null);

    expect(updateWorkItem("item-a", { title: "New" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("reports the broken rules", () => {
    const { updateWorkItem } = setUp();

    expect(updateWorkItem("item-a", { title: "" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "title", code: "required" }],
    });
  });

  test("looks nothing up when a rule is broken", () => {
    const { updateWorkItem, lookups } = setUp();

    updateWorkItem("item-a", { title: "" });

    expect(lookups()).toBe(0);
  });

  test("reads the time once on a change", () => {
    const { updateWorkItem, readings } = setUp();

    updateWorkItem("item-a", { title: "New title" });

    expect(readings()).toBe(1);
  });

  test("reads no time when a rule is broken", () => {
    const { updateWorkItem, readings } = setUp();

    updateWorkItem("item-a", { title: "" });

    expect(readings()).toBe(0);
  });

  test("reads no time when nothing changes", () => {
    const { updateWorkItem, readings } = setUp();

    updateWorkItem("item-a", { title: "Old title" });

    expect(readings()).toBe(0);
  });
});
