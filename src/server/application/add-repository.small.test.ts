import { describe, expect, test } from "bun:test";

import { createAddRepository } from "@/server/application/add-repository";
import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { Product } from "@/server/domain/product";
import type {
  NewRepository,
  RepositoryFieldError,
} from "@/server/domain/repository";
import type { GithubRepository } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-05T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [],
  extension: null,
  issueLabelPrefix: null,
  workItemCount: 0,
};

const REPOSITORY: GithubRepository = {
  githubId: "R_1",
  fullName: "Acme/Blog-Web",
  isPrivate: false,
  isArchived: false,
  permission: "ADMIN",
  owner: { kind: "organization", login: "Acme", viewerIsMember: true },
};

function found(
  repository: GithubRepository | null,
): GithubAnswer<FoundRepository> {
  return { ok: true, value: { viewerLogin: "kumo-labs", repository } };
}

// プロダクト、GitHub の答え、書き込みの結果を決めて組み立てる。問い合わせと書き込みを記録する。
// `stored` に undefined を明示したときは、プロダクトがないことにする。既定値の構文では、undefined が既定値に替わるため。
function setUp(
  options: {
    stored?: Product | undefined;
    answer?: GithubAnswer<FoundRepository>;
    written?: ReturnType<ProductRepository["addRepository"]>;
  } = {},
) {
  const { answer = found(REPOSITORY), written = "added" } = options;
  const stored = "stored" in options ? options.stored : PRODUCT;
  const asked: string[] = [];
  const added: NewRepository[] = [];
  // 着手の確かめを頼んだ回数。
  const mayStart = { count: 0 };
  const addRepository = createAddRepository({
    repository: {
      findById: () => stored,
      addRepository: (newRepository) => {
        added.push(newRepository);
        return written;
      },
    },
    github: {
      findById: async (githubId) => {
        asked.push(githubId);
        return answer;
      },
      findByName: async () => answer,
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => "repository-a" },
    onMayStart: () => {
      mayStart.count += 1;
    },
  });
  return { addRepository, asked, added, mayStart };
}

describe("createAddRepository", () => {
  test("returns the id of the registered repository", async () => {
    const { addRepository } = setUp();

    expect(await addRepository("product-a", { githubId: "R_1" })).toEqual({
      ok: true,
      value: { id: "repository-a" },
    });
  });

  test("asks GitHub by the chosen id", async () => {
    const { addRepository, asked } = setUp();

    await addRepository("product-a", { githubId: "R_1" });

    expect(asked).toEqual(["R_1"]);
  });

  test("stores GitHub's name and id", async () => {
    const { addRepository, added } = setUp();

    await addRepository("product-a", { githubId: "R_1" });

    expect(added).toEqual([
      {
        id: "repository-a",
        productId: "product-a",
        fullName: "Acme/Blog-Web",
        githubId: "R_1",
        createdAt: NOW,
      },
    ]);
  });

  test("does not ask GitHub for a product that is gone", async () => {
    const { addRepository, asked } = setUp({ stored: undefined });

    await addRepository("product-a", { githubId: "R_1" });

    expect(asked).toEqual([]);
  });

  test.each<
    [string, GithubAnswer<FoundRepository>, RepositoryFieldError["code"]]
  >([
    ["missing", found(null), "not_found"],
    ["read only", found({ ...REPOSITORY, permission: "READ" }), "no_push"],
    ["archived", found({ ...REPOSITORY, isArchived: true }), "archived"],
  ])(
    "refuses a repository it may not use (%s)",
    async (_case, answer, code) => {
      const { addRepository } = setUp({ answer });

      expect(await addRepository("product-a", { githubId: "R_1" })).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "repository", code }],
      });
    },
  );

  test("reports gh as unavailable with the kind of failure", async () => {
    const { addRepository } = setUp({
      answer: { ok: false, failure: "gh_timeout" },
    });

    expect(await addRepository("product-a", { githubId: "R_1" })).toEqual({
      ok: false,
      reason: "unavailable",
      errors: [{ field: "repository", code: "gh_timeout" }],
    });
  });

  test.each<[string, Product | undefined, "added" | "product_not_found"]>([
    ["gone before asking", undefined, "added"],
    ["gone while asking", PRODUCT, "product_not_found"],
  ])(
    "answers not found for a product that is gone (%s)",
    async (_case, stored, written) => {
      const { addRepository } = setUp({ stored, written });

      expect(await addRepository("product-a", { githubId: "R_1" })).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
  );

  test("refuses a repository already in the product", async () => {
    const { addRepository } = setUp({ written: "already_registered" });

    expect(await addRepository("product-a", { githubId: "R_1" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "already_registered" }],
    });
  });

  test("refuses a repository that is the extension repository of a product", async () => {
    const { addRepository } = setUp({ written: "registered_as_extension" });

    expect(await addRepository("product-a", { githubId: "R_1" })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "repository", code: "registered_as_extension" }],
    });
  });

  test("asks for a start check after registering", async () => {
    const { addRepository, mayStart } = setUp();

    await addRepository("product-a", { githubId: "R_1" });

    expect(mayStart.count).toBe(1);
  });

  test.each<[string, Parameters<typeof setUp>[0]]>([
    ["gh fails", { answer: { ok: false, failure: "gh_timeout" } }],
    ["already registered", { written: "already_registered" }],
    ["extension repository", { written: "registered_as_extension" }],
    ["product gone while asking", { written: "product_not_found" }],
  ])(
    "does not ask for a start check when registering fails (%s)",
    async (_case, options) => {
      const { addRepository, mayStart } = setUp(options);

      await addRepository("product-a", { githubId: "R_1" });

      expect(mayStart.count).toBe(0);
    },
  );
});
