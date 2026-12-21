import { describe, expect, test } from "bun:test";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createPurgeDeletedProducts } from "@/server/application/purge-deleted-products";
import type { SettingChangeEntry } from "@/server/domain/setting-change";

const NOW = new Date("2026-12-02T09:00:00.000Z");

// 2件を消す保存先で組み立て、渡された境目を記録する。
function setUp() {
  const thresholds: number[] = [];
  const entries: SettingChangeEntry[] = [];
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: () => undefined,
    rename: () => "renamed",
    markDeleted: () => false,
    restore: () => "restored",
    purgeDeletedBefore: (threshold, entry) => {
      thresholds.push(threshold);
      entries.push(entry);
      return 2;
    },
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
  const purge = createPurgeDeletedProducts({
    repository,
    clock: { now: () => NOW },
  });
  return { purge, thresholds, entries };
}

describe("createPurgeDeletedProducts", () => {
  test("purges the products deleted 30 days or more before now", () => {
    const { purge, thresholds } = setUp();

    purge();

    expect(thresholds).toEqual([
      new Date("2026-11-02T09:00:00.000Z").getTime(),
    ]);
  });

  test("purges as the factory", () => {
    const { purge, entries } = setUp();

    purge();

    expect(entries).toEqual(["factory"]);
  });

  test("returns the number of purged products", () => {
    const { purge } = setUp();

    expect(purge()).toBe(2);
  });
});
