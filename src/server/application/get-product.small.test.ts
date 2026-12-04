import { describe, expect, test } from "bun:test";

import { createGetProduct } from "@/server/application/get-product";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Product } from "@/server/domain/product";

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  repositories: [
    { id: "repository-a", fullName: "acme/blog-web", githubId: null },
  ],
  workItemCount: 0,
};

// 1件だけを持つ保存先で組み立てる。
function setUp() {
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    rename: () => "renamed",
    markDeleted: () => false,
    restore: () => "restored",
    purgeDeletedBefore: () => 0,
    addRepository: () => "added",
    removeRepository: () => ({ kind: "not_found" }),
    findRepository: () => undefined,
    recordRepositoryCheck: () => undefined,
  };
  return createGetProduct({ repository });
}

describe("createGetProduct", () => {
  test("returns the product with its repositories", () => {
    expect(setUp()("product-a")).toEqual(PRODUCT);
  });

  test("returns undefined for an unknown id", () => {
    expect(setUp()("product-x")).toBeUndefined();
  });
});
