import { describe, expect, test } from "bun:test";

import type {
  FoundRepository,
  GithubAnswer,
} from "@/server/application/ports/github-repositories";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { createSetProductExtension } from "@/server/application/set-product-extension";
import { createStartBlocks } from "@/server/application/start-blocks";
import type { Product, ProductExtension } from "@/server/domain/product";
import type { ExtensionFieldError } from "@/server/domain/repository";
import type { GithubRepository } from "@/server/domain/repository-access";
import type { RepositoryOwner } from "@/server/domain/repository-identity";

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
    // 登録してあるリポジトリ(消したプロダクトのものも含む)。
    works?: readonly RepositoryOwner[];
    // 名前で引いたときの答え。
    byName?: (fullName: string) => GithubAnswer<FoundRepository>;
    // 最初に読んだ後、GitHub の答えを待つ間に結び直された拡張リポジトリ。書き込みの直前に読むと、これが見える。
    linkedMeanwhile?: ProductExtension;
  } = {},
) {
  const {
    answer = found(REPOSITORY),
    written = "set",
    works = [],
    byName = () => found(null),
  } = options;
  const stored = "stored" in options ? options.stored : PRODUCT;
  const asked: string[] = [];
  const askedByName: string[] = [];
  const set: { productId: string; extension: ProductExtension }[] = [];
  const modes: (boolean | undefined)[] = [];
  const forgotten: string[] = [];
  const events: string[] = [];
  const blocks = createStartBlocks();
  blocks.set("item-1", {
    reason: "extension_unavailable",
    githubId: "R_old",
  });
  let reads = 0;
  const setProductExtension = createSetProductExtension({
    repository: {
      findById: () => {
        reads += 1;
        return reads > 1 &&
          stored !== undefined &&
          options.linkedMeanwhile !== undefined
          ? { ...stored, extension: options.linkedMeanwhile }
          : stored;
      },
      listWorkRepositories: () => works,
      setExtension: (productId, extension, mode) => {
        set.push({ productId, extension });
        modes.push(mode?.ifEmpty);
        return written;
      },
    },
    github: {
      findById: async (githubId) => {
        asked.push(githubId);
        return answer;
      },
      findByName: async (fullName) => {
        askedByName.push(fullName);
        return byName(fullName);
      },
    },
    extensionChecks: {
      forget: (githubId) => {
        forgotten.push(githubId);
      },
    },
    blocks,
    onMayStart: () => {
      events.push("may start");
    },
  });
  return {
    setProductExtension,
    asked,
    askedByName,
    set,
    modes,
    forgotten,
    events,
    blocks,
  };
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
  describe("with a work repository that has no id", () => {
    const LEGACY: RepositoryOwner = { githubId: null, fullName: "acme/old" };

    test("refuses the repository that the old name now points to", async () => {
      const { setProductExtension } = setUp({
        works: [LEGACY],
        byName: () => found(REPOSITORY),
      });

      expect(
        await setProductExtension("product-a", { githubId: "R_kit" }),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "extension", code: "registered_as_work_repository" }],
      });
    });

    test("looks the old name up by name", async () => {
      const { setProductExtension, askedByName } = setUp({
        works: [LEGACY],
        byName: () => found(REPOSITORY),
      });

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(askedByName).toEqual(["acme/old"]);
    });

    test("writes nothing when the old name points to the chosen repository", async () => {
      const { setProductExtension, set } = setUp({
        works: [LEGACY],
        byName: () => found(REPOSITORY),
      });

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(set).toEqual([]);
    });

    test("sets the repository when the old name points to another one", async () => {
      const { setProductExtension } = setUp({
        works: [LEGACY],
        byName: () => found({ ...REPOSITORY, githubId: "R_other" }),
      });

      expect(
        await setProductExtension("product-a", { githubId: "R_kit" }),
      ).toEqual({ ok: true });
    });

    test("sets the repository when the old name is gone", async () => {
      const { setProductExtension } = setUp({ works: [LEGACY] });

      expect(
        await setProductExtension("product-a", { githubId: "R_kit" }),
      ).toEqual({ ok: true });
    });

    test("reports gh as unavailable when the old name cannot be looked up", async () => {
      const { setProductExtension } = setUp({
        works: [LEGACY],
        byName: () => ({ ok: false, failure: "gh_timeout" }),
      });

      expect(
        await setProductExtension("product-a", { githubId: "R_kit" }),
      ).toEqual({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "extension", code: "gh_timeout" }],
      });
    });

    test("looks each name up once, however the case differs", async () => {
      const { setProductExtension, askedByName } = setUp({
        works: [LEGACY, { githubId: null, fullName: "ACME/Old" }],
      });

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(askedByName).toEqual(["acme/old"]);
    });
  });

  test("makes no lookup by name when every work repository has an id", async () => {
    const { setProductExtension, askedByName } = setUp({
      works: [{ githubId: "R_web", fullName: "acme/web" }],
    });

    await setProductExtension("product-a", { githubId: "R_kit" });

    expect(askedByName).toEqual([]);
  });
  test.each<[string, { ifEmpty?: boolean }, boolean]>([
    ["by default", {}, false],
    ["when asked", { ifEmpty: true }, true],
  ])(
    "tells the storage to set only if empty %s",
    async (_case, extra, expected) => {
      const { setProductExtension, modes } = setUp();

      await setProductExtension("product-a", { githubId: "R_kit", ...extra });

      expect(modes).toEqual([expected]);
    },
  );

  test("answers occupied when another repository is linked", async () => {
    const { setProductExtension } = setUp({ written: "occupied" });

    expect(
      await setProductExtension("product-a", {
        githubId: "R_kit",
        ifEmpty: true,
      }),
    ).toEqual({ ok: false, reason: "occupied" });
  });

  describe("after it linked the repository", () => {
    const OLD: Product = {
      ...PRODUCT,
      extension: { fullName: "acme/old-kit", githubId: "R_old" },
    };

    test("forgets the memory of the new extension repository by its GitHub id", async () => {
      const { setProductExtension, forgotten } = setUp();

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(forgotten).toEqual(["R_kit"]);
    });

    test("clears the marks of the repository linked just before it wrote, not the one it read first", async () => {
      const { setProductExtension, blocks } = setUp({
        linkedMeanwhile: { fullName: "acme/old-kit", githubId: "R_old" },
      });

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(blocks.list()).toEqual([]);
    });

    test("has the start checked", async () => {
      const { setProductExtension, events } = setUp();

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(events).toEqual(["may start"]);
    });

    test("clears the marks of the extension repository it replaced", async () => {
      const { setProductExtension, blocks } = setUp({ stored: OLD });

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(blocks.list()).toEqual([]);
    });

    test("keeps the marks of another extension repository that has the same name as the replaced one", async () => {
      const { setProductExtension, blocks } = setUp({
        stored: {
          ...PRODUCT,
          extension: { fullName: "acme/old-kit", githubId: "R_recreated" },
        },
      });
      const mark = blocks.get("item-1");

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect([mark?.reason, blocks.get("item-1")]).toEqual([
        "extension_unavailable",
        mark,
      ]);
    });

    test("keeps the marks of another extension repository when nothing was replaced", async () => {
      const { setProductExtension, blocks } = setUp();

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect(blocks.list().length).toBe(1);
    });
  });

  test.each([
    ["the storage refuses", { written: "occupied" }],
    ["GitHub finds nothing", { answer: found(null) }],
  ] as const)(
    "forgets nothing and has no start checked when %s",
    async (_case, options) => {
      const { setProductExtension, forgotten, events } = setUp(options);

      await setProductExtension("product-a", { githubId: "R_kit" });

      expect([forgotten, events]).toEqual([[], []]);
    },
  );
});
