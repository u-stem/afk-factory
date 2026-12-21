import { describe, expect, test } from "bun:test";

import { createDeleteProduct } from "@/server/application/delete-product";
import type { ProductRepository } from "@/server/application/ports/product-repository";

const NOW = new Date("2026-12-02T09:00:00.000Z");

// 印を付けられるかを決めた保存先で組み立て、渡された引数を記録する。
function setUp(marks: boolean) {
  const calls: { id: string; deletedAt: Date }[] = [];
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: () => undefined,
    rename: () => "renamed",
    markDeleted: (id, deletedAt) => {
      calls.push({ id, deletedAt });
      return marks;
    },
    restore: () => "restored",
    purgeDeletedBefore: () => 0,
    addRepository: () => "added",
    removeRepository: () => ({ kind: "not_found" }),
    findRepository: () => undefined,
    recordRepositoryCheck: () => undefined,
    listRepositoryChecks: () => new Map(),
    listRepositoryRegistrations: () => new Map(),
    listRegisteredRepositories: () => [],
    setExtension: () => "set",
    clearExtension: () => "cleared",
    listExtensionRepositories: () => [],
    listLiveExtensions: () => [],
    renameExtension: () => {},
    listWorkRepositories: () => [],
    setIssueLabelPrefix: () => "set",
    findRunLimits: () => undefined,
    setRunLimits: () => "set",
    listLabeledProducts: () => [],
    listIntakeProducts: () => ({ products: [], unreadable: [] }),
  };
  const deleteProduct = createDeleteProduct({
    repository,
    clock: { now: () => NOW },
  });
  return { deleteProduct, calls };
}

describe("createDeleteProduct", () => {
  test("returns ok after marking the product", () => {
    const { deleteProduct } = setUp(true);

    expect(deleteProduct("product-a")).toEqual({ ok: true });
  });

  test("returns not_found when nothing was marked", () => {
    const { deleteProduct } = setUp(false);

    expect(deleteProduct("product-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("marks the product with the time from the clock", () => {
    const { deleteProduct, calls } = setUp(true);

    deleteProduct("product-a");

    expect(calls).toEqual([{ id: "product-a", deletedAt: NOW }]);
  });
});
