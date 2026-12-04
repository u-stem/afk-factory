import { describe, expect, test } from "bun:test";

import { createAddWorkItem } from "@/server/application/add-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { Product } from "@/server/domain/product";
import type { NewWorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [
    { id: "repository-api", fullName: "acme/api", githubId: null },
    { id: "repository-web", fullName: "acme/web", githubId: null },
  ],
  workItemCount: 0,
};

type Input = Parameters<ReturnType<typeof createAddWorkItem>>[0];

function input(overrides: Partial<Input> = {}): Input {
  return {
    title: "Add a work item",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    ...overrides,
  };
}

// 時刻が固定の Clock と、決まった順に ID を返す IdGenerator で組み立てる。
function setUp() {
  const added: NewWorkItem[] = [];
  const repository: WorkItemRepository = {
    add: (item) => {
      added.push(item);
    },
    listUnfinished: () => [],
    listFinished: () => [],
    countFinished: () => new Map(),
    findById: () => undefined,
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
  let issued = 0;
  const addWorkItem = createAddWorkItem({
    repository,
    products: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        issued += 1;
        return `id-${issued}`;
      },
    },
  });
  return { addWorkItem, added, issuedCount: () => issued };
}

describe("createAddWorkItem", () => {
  test("returns the id of the added item", () => {
    const { addWorkItem } = setUp();

    const result = addWorkItem(input());

    expect(result).toEqual({ ok: true, value: { id: "id-1" } });
  });

  test("stores the item with the id and the time from the ports", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input());

    expect(added).toEqual([
      {
        id: "id-1",
        title: "Add a work item",
        kind: "feature",
        description: "",
        productId: null,
        repository: null,
        status: "todo",
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
  });

  test("stores the product of the item", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ productId: "product-a" }));

    expect(added.map((item) => item.productId)).toEqual(["product-a"]);
  });

  test("rejects a product that is gone", () => {
    const { addWorkItem } = setUp();

    expect(addWorkItem(input({ productId: "product-x" }))).toEqual({
      ok: false,
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("stores nothing for a product that is gone", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ productId: "product-x" }));

    expect(added).toEqual([]);
  });

  test("stores the repository of the item", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ productId: "product-a", repository: "acme/web" }));

    expect(added.map((item) => item.repository)).toEqual(["acme/web"]);
  });

  test("rejects a repository that the product does not have", () => {
    const { addWorkItem } = setUp();

    expect(
      addWorkItem(input({ productId: "product-a", repository: "acme/other" })),
    ).toEqual({
      ok: false,
      errors: [{ field: "repository", code: "invalid_value" }],
    });
  });

  test("stores nothing when a rule is broken", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ title: "" }));

    expect(added).toEqual([]);
  });

  test("draws no id when the input is rejected", () => {
    const { addWorkItem, issuedCount } = setUp();

    addWorkItem(input({ title: "" }));

    expect(issuedCount()).toBe(0);
  });
});
