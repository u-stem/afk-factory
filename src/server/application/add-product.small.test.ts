import { describe, expect, test } from "bun:test";

import { createAddProduct } from "@/server/application/add-product";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { ProductValues } from "@/server/domain/product";

const NOW = new Date("2026-12-02T09:00:00.000Z");

// 書き込みの結果を決めた保存先と、時刻が固定の Clock と、決まった順に ID を返す IdGenerator で組み立てる。
function setUp(result: "added" | "name_taken" = "added") {
  const added: ProductValues[] = [];
  const repository: ProductRepository = {
    add: (product) => {
      added.push(product);
      return result;
    },
    list: () => [],
    findById: () => undefined,
    rename: () => "renamed",
    markDeleted: () => false,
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
  let issued = 0;
  const addProduct = createAddProduct({
    repository,
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        issued += 1;
        return `id-${issued}`;
      },
    },
  });
  return { addProduct, added, issuedCount: () => issued };
}

describe("createAddProduct", () => {
  test("returns the id of the added product", () => {
    const { addProduct } = setUp();

    expect(addProduct({ name: "ブログ" })).toEqual({
      ok: true,
      value: { id: "id-1" },
    });
  });

  test("stores the trimmed name with the id and the time from the ports", () => {
    const { addProduct, added } = setUp();

    addProduct({ name: "  ブログ " });

    expect(added).toEqual([
      { id: "id-1", name: "ブログ", createdAt: NOW, updatedAt: NOW },
    ]);
  });

  test("reports the broken rule", () => {
    const { addProduct } = setUp();

    expect(addProduct({ name: " " })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "required" }],
    });
  });

  test("draws no id when the name is rejected", () => {
    const { addProduct, issuedCount } = setUp();

    addProduct({ name: "" });

    expect(issuedCount()).toBe(0);
  });

  test("reports a name taken by an alive product", () => {
    const { addProduct } = setUp("name_taken");

    expect(addProduct({ name: "ブログ" })).toEqual({
      ok: false,
      reason: "conflict",
      errors: [{ field: "name", code: "name_taken" }],
    });
  });
});
