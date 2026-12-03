import { describe, expect, test } from "bun:test";

import { createAddRepository } from "@/server/application/add-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Product } from "@/server/domain/product";
import type {
  NewRepository,
  RepositoryLookupResult,
} from "@/server/domain/repository";

const NOW = new Date("2026-12-02T09:00:00.000Z");
const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  repositories: [],
};

// 問い合わせの前に見えるプロダクト、GitHub の答え、書き込みの結果を決めて組み立てる。問い合わせと書き込みを記録する。
// プロダクトがない保存先は `stored: null` で表す。
function setUp({
  stored = PRODUCT,
  answers = [
    { ok: true, fullName: "Acme/Blog-Web", isFork: false, parent: null },
  ],
  written = "added",
}: {
  stored?: Product | null;
  answers?: readonly RepositoryLookupResult[];
  written?: "added" | "product_not_found" | "already_registered";
} = {}) {
  const lookups: string[][] = [];
  const added: NewRepository[] = [];
  const repository: ProductRepository = {
    add: () => "added",
    list: () => [],
    findById: (id) => (id === PRODUCT.id ? (stored ?? undefined) : undefined),
    rename: () => "renamed",
    markDeleted: () => false,
    restore: () => "restored",
    purgeDeletedBefore: () => 0,
    addRepository: (newRepository) => {
      added.push(newRepository);
      return written;
    },
    removeRepository: () => false,
  };
  const addRepository = createAddRepository({
    repository,
    github: {
      lookup: async (references) => {
        lookups.push([...references]);
        return answers;
      },
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => "repository-a" },
  });
  return { addRepository, lookups, added };
}

describe("createAddRepository", () => {
  test("returns the id of the registered repository", async () => {
    const { addRepository } = setUp();

    expect(
      await addRepository("product-a", { repository: "acme/blog-web" }),
    ).toEqual({ ok: true, value: { id: "repository-a" } });
  });

  test("stores the canonical name from GitHub", async () => {
    const { addRepository, added } = setUp();

    await addRepository("product-a", { repository: "acme/blog-web" });

    expect(added).toEqual([
      {
        id: "repository-a",
        productId: "product-a",
        fullName: "Acme/Blog-Web",
        createdAt: NOW,
      },
    ]);
  });

  test("asks GitHub with the owner/name taken out of a URL", async () => {
    const { addRepository, lookups } = setUp();

    await addRepository("product-a", {
      repository: "https://github.com/acme/blog-web.git",
    });

    expect(lookups).toEqual([["acme/blog-web"]]);
  });

  test("reports an input of the wrong format", async () => {
    const { addRepository } = setUp();

    expect(await addRepository("product-a", { repository: "acme" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "invalid_format" }],
    });
  });

  test("does not ask GitHub about an input of the wrong format", async () => {
    const { addRepository, lookups } = setUp();

    await addRepository("product-a", { repository: "acme --help" });

    expect(lookups).toEqual([]);
  });

  test("reports a repository that GitHub cannot find as an input error", async () => {
    const { addRepository } = setUp({
      answers: [{ ok: false, reason: "not_found" }],
    });

    expect(
      await addRepository("product-a", { repository: "acme/nope" }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "not_found" }],
    });
  });

  test.each([
    "gh_unavailable",
    "gh_unauthenticated",
    "gh_token_rejected",
  ] as const)(
    "reports a problem with gh as unavailable (%s)",
    async (reason) => {
      const { addRepository } = setUp({ answers: [{ ok: false, reason }] });

      expect(
        await addRepository("product-a", { repository: "acme/blog-web" }),
      ).toEqual({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "repository", code: reason }],
      });
    },
  );

  test.each([
    ["not_found", [{ ok: false, reason: "not_found" }]],
    ["gh_unavailable", [{ ok: false, reason: "gh_unavailable" }]],
  ] as const)(
    "stores nothing when GitHub does not return the repository (%s)",
    async (_name, answers) => {
      const { addRepository, added } = setUp({ answers });

      await addRepository("product-a", { repository: "acme/blog-web" });

      expect(added).toEqual([]);
    },
  );

  test("reports a product that is gone before asking GitHub", async () => {
    const { addRepository } = setUp({ stored: null });

    expect(
      await addRepository("product-a", { repository: "acme/blog-web" }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test("does not ask GitHub for a product that is gone", async () => {
    const { addRepository, lookups } = setUp({ stored: null });

    await addRepository("product-a", { repository: "acme/blog-web" });

    expect(lookups).toEqual([]);
  });

  test("reports a product deleted while GitHub was asked", async () => {
    const { addRepository } = setUp({ written: "product_not_found" });

    expect(
      await addRepository("product-a", { repository: "acme/blog-web" }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test("reports a repository already registered to the product", async () => {
    const { addRepository } = setUp({ written: "already_registered" });

    expect(
      await addRepository("product-a", { repository: "acme/blog-web" }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });
  });
});
