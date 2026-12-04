import { describe, expect, test } from "bun:test";

import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createRestoreRepository } from "@/server/application/restore-repository";
import type { NewRepository } from "@/server/domain/repository";

const NOW = new Date("2026-12-02T09:00:00.000Z");

// 書き込みの結果を決めた保存先で組み立て、書き込みを記録する。
function setUp(
  written: "added" | "product_not_found" | "already_registered" = "added",
) {
  const added: NewRepository[] = [];
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: () => undefined,
    rename: () => "renamed",
    markDeleted: () => false,
    restore: () => "restored",
    purgeDeletedBefore: () => 0,
    addRepository: (newRepository) => {
      added.push(newRepository);
      return written;
    },
    removeRepository: () => ({ kind: "not_found" }),
    findRepository: () => undefined,
    recordRepositoryCheck: () => undefined,
  };
  const restoreRepository = createRestoreRepository({
    repository,
    clock: { now: () => NOW },
    idGenerator: { generate: () => "repository-b" },
  });
  return { restoreRepository, added };
}

describe("createRestoreRepository", () => {
  test("returns ok after registering the name again", () => {
    const { restoreRepository } = setUp();

    expect(
      restoreRepository("product-a", { fullName: "Acme/Blog-Web" }),
    ).toEqual({ ok: true });
  });

  test("stores the name as it is with a new id and time", () => {
    const { restoreRepository, added } = setUp();

    restoreRepository("product-a", { fullName: "Acme/Blog-Web" });

    expect(added).toEqual([
      {
        id: "repository-b",
        productId: "product-a",
        fullName: "Acme/Blog-Web",
        githubId: null,
        createdAt: NOW,
      },
    ]);
  });

  test("reports a repository that is already registered again", () => {
    const { restoreRepository } = setUp("already_registered");

    expect(
      restoreRepository("product-a", { fullName: "Acme/Blog-Web" }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });
  });

  test("reports a product that is gone", () => {
    const { restoreRepository } = setUp("product_not_found");

    expect(
      restoreRepository("product-a", { fullName: "Acme/Blog-Web" }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test("rejects a name that is not owner/name", () => {
    const { restoreRepository } = setUp();

    expect(
      restoreRepository("product-a", {
        fullName: "https://github.com/acme/blog-web",
      }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "invalid_format" }],
    });
  });

  test("stores nothing for a name that is not owner/name", () => {
    const { restoreRepository, added } = setUp();

    restoreRepository("product-a", { fullName: " acme/blog-web" });

    expect(added).toEqual([]);
  });
});
