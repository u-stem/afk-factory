import { describe, expect, test } from "bun:test";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createRenameProduct } from "@/server/application/rename-product";
import type { Product } from "@/server/domain/product";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  repositories: [],
  extension: null,
  workItemCount: 0,
};

// 1件だけを持つ保存先で組み立て、書き込みと読み出しを記録する。
// プロダクトがない保存先は `null` で表す。`undefined` を渡すと既定値の PRODUCT になってしまうため。
function setUp(
  stored: Product | null = PRODUCT,
  written: "renamed" | "not_found" | "name_taken" = "renamed",
) {
  const renames: { id: string; name: string; updatedAt: Date }[] = [];
  let lookups = 0;
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: () => {
      lookups += 1;
      return stored ?? undefined;
    },
    rename: (id, name, updatedAt) => {
      renames.push({ id, name, updatedAt });
      return written;
    },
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
  const renameProduct = createRenameProduct({
    repository,
    clock: { now: () => NOW },
  });
  return { renameProduct, renames, lookups: () => lookups };
}

describe("createRenameProduct", () => {
  test("returns ok after a change", () => {
    const { renameProduct } = setUp();

    expect(renameProduct("product-a", { name: "日記" })).toEqual({ ok: true });
  });

  test("writes the trimmed name with the time from the clock", () => {
    const { renameProduct, renames } = setUp();

    renameProduct("product-a", { name: " 日記 " });

    expect(renames).toEqual([
      { id: "product-a", name: "日記", updatedAt: NOW },
    ]);
  });

  test("writes nothing when the name stays the same", () => {
    const { renameProduct, renames } = setUp();

    renameProduct("product-a", { name: "ブログ" });

    expect(renames).toEqual([]);
  });

  test("returns ok when the name stays the same", () => {
    const { renameProduct } = setUp();

    expect(renameProduct("product-a", { name: "ブログ" })).toEqual({
      ok: true,
    });
  });

  test("reports the broken rule", () => {
    const { renameProduct } = setUp();

    expect(renameProduct("product-a", { name: "" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "name", code: "required" }],
    });
  });

  test("looks nothing up when the rule is broken", () => {
    const { renameProduct, lookups } = setUp();

    renameProduct("product-a", { name: "" });

    expect(lookups()).toBe(0);
  });

  test("reports a missing product", () => {
    const { renameProduct } = setUp(null);

    expect(renameProduct("product-a", { name: "日記" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("reports a product that was deleted before the write", () => {
    const { renameProduct } = setUp(PRODUCT, "not_found");

    expect(renameProduct("product-a", { name: "日記" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("reports a name taken by another product", () => {
    const { renameProduct } = setUp(PRODUCT, "name_taken");

    expect(renameProduct("product-a", { name: "日記" })).toEqual({
      ok: false,
      reason: "conflict",
      errors: [{ field: "name", code: "name_taken" }],
    });
  });
});
