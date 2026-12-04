import { describe, expect, test } from "bun:test";

import { createGetWorkItem } from "@/server/application/get-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { StartBlocks } from "@/server/application/start-blocks";
import type { Product } from "@/server/domain/product";
import type { StartBlocker } from "@/server/domain/start-blocker";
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
  repositories: [
    { id: "repository-web", fullName: "acme/web", githubId: null },
  ],
  workItemCount: 1,
};

// リポジトリのないプロダクトと、2つあるプロダクト。着手できない理由を出し分けるため。
const EMPTY_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-empty",
  repositories: [],
};
const TWO_PRODUCT: Product = {
  ...PRODUCT,
  id: "product-two",
  repositories: [
    { id: "repository-web", fullName: "acme/web", githubId: null },
    { id: "repository-api", fullName: "acme/api", githubId: null },
  ],
};

function setUp(stored: WorkItem, missingConfig = false) {
  const repository: WorkItemRepository = {
    add: () => {},
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: (id) => (id === stored.id ? stored : undefined),
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
    setStatus: () => false,
    finish: () => false,
    listStartCandidates: () => [],
    countByStatus: () => 0,
  };
  const blocks: Pick<StartBlocks, "get"> = {
    get: () =>
      missingConfig ? { reason: "missing_config", sha: "abc" } : undefined,
  };
  return createGetWorkItem({
    repository,
    products: {
      findById: (id) =>
        [PRODUCT, EMPTY_PRODUCT, TWO_PRODUCT].find(
          (product) => product.id === id,
        ),
    },
    blocks,
  });
}

describe("createGetWorkItem", () => {
  test("returns the item with the id", () => {
    const getWorkItem = setUp(ITEM);

    const result = getWorkItem("id-1");

    expect(result).toEqual({
      ...ITEM,
      effectiveRepository: null,
      startBlocker: "no_product",
    });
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

  test.each<[string, Partial<WorkItem>, boolean, StartBlocker | null]>([
    ["no product", {}, false, "no_product"],
    [
      "deleted product",
      { productId: PRODUCT.id, effectiveProductId: null },
      false,
      "no_product",
    ],
    [
      "product without repositories",
      { productId: EMPTY_PRODUCT.id, effectiveProductId: EMPTY_PRODUCT.id },
      false,
      "no_repository",
    ],
    [
      "several repositories and none chosen",
      { productId: TWO_PRODUCT.id, effectiveProductId: TWO_PRODUCT.id },
      false,
      "repository_not_chosen",
    ],
    [
      "ready to start",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      false,
      null,
    ],
    [
      "missing config",
      { productId: PRODUCT.id, effectiveProductId: PRODUCT.id },
      true,
      "missing_config",
    ],
    [
      "not waiting",
      {
        status: "running",
        productId: PRODUCT.id,
        effectiveProductId: PRODUCT.id,
      },
      true,
      null,
    ],
  ])(
    "fills the start blocker (%s)",
    (_case, overrides, missingConfig, expected) => {
      const getWorkItem = setUp({ ...ITEM, ...overrides }, missingConfig);

      expect(getWorkItem("id-1")?.startBlocker).toBe(expected);
    },
  );
});
