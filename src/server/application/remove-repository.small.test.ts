import { describe, expect, test } from "bun:test";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createRemoveRepository } from "@/server/application/remove-repository";

// 消せるかを決めた保存先で組み立て、渡された ID を記録する。
function setUp(removes: boolean) {
  const calls: [string, string][] = [];
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: () => undefined,
    rename: () => "renamed",
    markDeleted: () => false,
    restore: () => "restored",
    purgeDeletedBefore: () => 0,
    addRepository: () => "added",
    removeRepository: (productId, repositoryId) => {
      calls.push([productId, repositoryId]);
      return removes;
    },
    findRepository: () => undefined,
    recordRepositoryCheck: () => undefined,
  };
  return { removeRepository: createRemoveRepository({ repository }), calls };
}

describe("createRemoveRepository", () => {
  test("returns ok after removing", () => {
    const { removeRepository } = setUp(true);

    expect(removeRepository("product-a", "repository-a")).toEqual({
      ok: true,
    });
  });

  test("returns not_found when nothing was removed", () => {
    const { removeRepository } = setUp(false);

    expect(removeRepository("product-a", "repository-a")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("passes the product and the repository to the repository", () => {
    const { removeRepository, calls } = setUp(true);

    removeRepository("product-a", "repository-a");

    expect(calls).toEqual([["product-a", "repository-a"]]);
  });
});
