import { describe, expect, test } from "bun:test";

import { createGetWorkItem } from "@/server/application/get-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Product } from "@/server/domain/product";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "id-1",
  number: 1,
  title: "Add a work item",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "todo",
  position: 0,
  effectiveProductId: null,
  createdAt: NOW,
  updatedAt: new Date("2026-12-01T10:30:00.000Z"),
};

// リポジトリが1つだけのプロダクト。選んでいなくても、そのリポジトリを使う。
const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [{ id: "repository-web", fullName: "acme/web" }],
  workItemCount: 1,
};

function setUp(stored: WorkItem) {
  const repository: WorkItemRepository = {
    add: () => {},
    list: () => [],
    findById: (id) => (id === stored.id ? stored : undefined),
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
    setStatus: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
  };
  return createGetWorkItem({
    repository,
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
  });
}

describe("createGetWorkItem", () => {
  test("returns the item with the id", () => {
    const getWorkItem = setUp(ITEM);

    const result = getWorkItem("id-1");

    expect(result).toEqual({ ...ITEM, effectiveRepository: null });
  });

  test("returns undefined for an unknown id", () => {
    const getWorkItem = setUp(ITEM);

    expect(getWorkItem("id-x")).toBeUndefined();
  });

  test.each<[string, Partial<WorkItem>, string | null]>([
    [
      "only repository of the product",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      "acme/web",
    ],
    [
      "deleted product",
      { productId: PRODUCT.id, effectiveProductId: null },
      null,
    ],
  ])("fills the repository to use (%s)", (_case, overrides, expected) => {
    const getWorkItem = setUp({ ...ITEM, ...overrides });

    expect(getWorkItem("id-1")?.effectiveRepository).toBe(expected);
  });
});
