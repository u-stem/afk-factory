import { describe, expect, test } from "bun:test";

import { createListProducts } from "@/server/application/list-products";
import type { ProductRepository } from "@/server/application/ports/product-repository";

describe("createListProducts", () => {
  test("returns the products from the repository", () => {
    const products = [
      { id: "product-a", name: "afk-factory", repositories: ["acme/web"] },
      { id: "product-b", name: "ブログ", repositories: [] },
    ];
    const repository: ProductRepository = {
      add: () => "added",
      list: () => products,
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

    expect(createListProducts({ repository })()).toEqual(products);
  });
});
