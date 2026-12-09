import { describe, expect, test } from "bun:test";

import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createSetProductExtension } from "@/server/application/set-product-extension";
import type { Product, ProductExtension } from "@/server/domain/product";
import type { ExtensionFieldError } from "@/server/domain/repository";
import type { GithubRepository } from "@/server/domain/repository-access";

const NOW = new Date("2026-12-05T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [],
  extension: null,
  workItemCount: 0,
};

const REPOSITORY: GithubRepository = {
  githubId: "R_kit",
  fullName: "Acme/Blog-Kit",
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
    written?: ReturnType<ProductRepository["setExtension"]>;
  } = {},
) {
  const { answer = found(REPOSITORY), written = "set" } = options;
  const stored = "stored" in options ? options.stored : PRODUCT;
  const asked: string[] = [];
  const set: { productId: string; extension: ProductExtension }[] = [];
  const setProductExtension = createSetProductExtension({
    repository: {
      findById: () => stored,
      setExtension: (productId, extension) => {
        set.push({ productId, extension });
        return written;
      },
    },
    github: {
      findById: async (githubId) => {
        asked.push(githubId);
        return answer;
      },
    },
  });
  return { setProductExtension, asked, set };
}

describe("createSetProductExtension", () => {
  test("succeeds for a repository the user may use", async () => {
    const { setProductExtension } = setUp();

    expect(
      await setProductExtension("product-a", { githubId: "R_kit" }),
    ).toEqual({ ok: true });
  });

  test("asks GitHub by the chosen id", async () => {
    const { setProductExtension, asked } = setUp();

    await setProductExtension("product-a", { githubId: "R_kit" });

    expect(asked).toEqual(["R_kit"]);
  });

  test("stores GitHub's name and id", async () => {
    const { setProductExtension, set } = setUp();

    await setProductExtension("product-a", { githubId: "R_kit" });

    expect(set).toEqual([
      {
        productId: "product-a",
        extension: { fullName: "Acme/Blog-Kit", githubId: "R_kit" },
      },
    ]);
  });

  test("does not ask GitHub for a product that is gone", async () => {
    const { setProductExtension, asked } = setUp({ stored: undefined });

    await setProductExtension("product-a", { githubId: "R_kit" });

    expect(asked).toEqual([]);
  });

  test.each<
    [string, GithubAnswer<FoundRepository>, ExtensionFieldError["code"]]
  >([
    ["missing", found(null), "not_found"],
    [
      "outside",
      found({
        ...REPOSITORY,
        owner: { kind: "user", login: "someone-else" },
      }),
      "owner_outside",
    ],
    ["read only", found({ ...REPOSITORY, permission: "READ" }), "no_push"],
    ["archived", found({ ...REPOSITORY, isArchived: true }), "archived"],
  ])(
    "refuses a repository it may not use (%s)",
    async (_case, answer, code) => {
      const { setProductExtension } = setUp({ answer });

      expect(
        await setProductExtension("product-a", { githubId: "R_kit" }),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "extension", code }],
      });
    },
  );

  test("writes nothing for a repository it may not use", async () => {
    const { setProductExtension, set } = setUp({
      answer: found({ ...REPOSITORY, isArchived: true }),
    });

    await setProductExtension("product-a", { githubId: "R_kit" });

    expect(set).toEqual([]);
  });

  test("reports gh as unavailable with the kind of failure", async () => {
    const { setProductExtension } = setUp({
      answer: { ok: false, failure: "gh_timeout" },
    });

    expect(
      await setProductExtension("product-a", { githubId: "R_kit" }),
    ).toEqual({
      ok: false,
      reason: "unavailable",
      errors: [{ field: "extension", code: "gh_timeout" }],
    });
  });

  test.each<[string, Product | undefined, "set" | "product_not_found"]>([
    ["gone before asking", undefined, "set"],
    ["gone while asking", PRODUCT, "product_not_found"],
  ])(
    "answers not found for a product that is gone (%s)",
    async (_case, stored, written) => {
      const { setProductExtension } = setUp({ stored, written });

      expect(
        await setProductExtension("product-a", { githubId: "R_kit" }),
      ).toEqual({ ok: false, reason: "not_found" });
    },
  );

  test("refuses a repository that is a work repository of a product", async () => {
    const { setProductExtension } = setUp({
      written: "registered_as_work_repository",
    });

    expect(
      await setProductExtension("product-a", { githubId: "R_kit" }),
    ).toEqual({
      ok: false,
      reason: "invalid",
      errors: [{ field: "extension", code: "registered_as_work_repository" }],
    });
  });
});
