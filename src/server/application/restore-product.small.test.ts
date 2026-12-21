import { describe, expect, test } from "bun:test";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createRestoreProduct } from "@/server/application/restore-product";

// 印を外した結果を決めた保存先で組み立てる。
function setUp(result: "restored" | "not_found" | "name_taken") {
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: () => undefined,
    rename: () => "renamed",
    markDeleted: () => false,
    restore: () => result,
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
  return createRestoreProduct({ repository });
}

describe("createRestoreProduct", () => {
  test("returns ok after restoring", () => {
    expect(setUp("restored")("product-a")).toEqual({ ok: true });
  });

  test("returns not_found when the product is gone", () => {
    expect(setUp("not_found")("product-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("reports a name taken by an alive product", () => {
    expect(setUp("name_taken")("product-a")).toEqual({
      ok: false,
      reason: "conflict",
      errors: [{ field: "name", code: "name_taken" }],
    });
  });
});
