import { describe, expect, test } from "bun:test";

import { createGetProduct } from "@/server/application/get-product";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { Product } from "@/server/domain/product";

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  repositories: [
    { id: "repository-a", fullName: "acme/blog-web", githubId: null },
    { id: "repository-b", fullName: "acme/blog-api", githubId: "R_2" },
  ],
  extension: null,
  workItemCount: 0,
};

// 設定のファイルの確かめの記憶。read が undefined なら、まだ読んでいない。
function configsOf(read: RepoConfigRead | undefined) {
  return {
    last: () =>
      read === undefined ? undefined : { sha: "a".repeat(40), read },
  };
}

function setUp(
  configs = configsOf(undefined),
  lastCheck: RepositoryCheck | null = null,
) {
  return createGetProduct({
    repository: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
      listRepositoryChecks: () =>
        new Map(
          lastCheck === null ? [] : [["repository-a", lastCheck] as const],
        ),
    },
    configs,
    extensionChecks: { last: () => undefined },
  });
}

describe("createGetProduct", () => {
  test("returns the product with the state of each repository", () => {
    expect(setUp()("product-a")).toEqual({
      ...PRODUCT,
      extension: null,
      repositories: [
        {
          id: "repository-a",
          fullName: "acme/blog-web",
          githubId: null,
          configMissing: false,
          blocker: null,
        },
        {
          id: "repository-b",
          fullName: "acme/blog-api",
          githubId: "R_2",
          configMissing: false,
          blocker: null,
        },
      ],
    });
  });

  describe("the extension repository", () => {
    const extension = { fullName: "acme/blog-kit", githubId: "R_kit" };

    function withExtension(last: ExtensionCheckOutcome | undefined) {
      return createGetProduct({
        repository: {
          findById: () => ({ ...PRODUCT, extension }),
          listRepositoryChecks: () => new Map(),
        },
        configs: configsOf(undefined),
        extensionChecks: { last: () => last },
      })("product-a");
    }

    test("is returned with the product", () => {
      expect(withExtension(undefined)?.extension).toEqual({
        ...extension,
        blocker: null,
      });
    });

    test("is null when the product has none", () => {
      expect(setUp()("product-a")?.extension).toBeNull();
    });

    test("shows that it cannot be synced", () => {
      expect(
        withExtension({ kind: "unsynced", empty: false })?.extension?.blocker,
      ).toEqual({ kind: "unavailable", cause: "sync" });
    });

    test("shows that it has no commit", () => {
      expect(
        withExtension({ kind: "unsynced", empty: true })?.extension?.blocker,
      ).toEqual({ kind: "unavailable", cause: "empty" });
    });

    test("shows why GitHub denied it", () => {
      expect(
        withExtension({ kind: "denied", reason: "owner_outside" })?.extension
          ?.blocker,
      ).toEqual({ kind: "unavailable", cause: "owner_outside" });
    });

    test("shows where its contents are wrong", () => {
      const issues = {
        items: [{ file: "mcp.json", problem: "not_json" as const }],
        omitted: 0,
      };

      expect(
        withExtension({
          kind: "checked",
          fullName: "acme/blog-kit",
          sha: "a".repeat(40),
          verdict: { kind: "invalid", issues },
        })?.extension?.blocker,
      ).toEqual({ kind: "invalid", issues });
    });

    test("shows nothing when its contents are valid", () => {
      expect(
        withExtension({
          kind: "checked",
          fullName: "acme/blog-kit",
          sha: "a".repeat(40),
          verdict: { kind: "valid" },
        })?.extension?.blocker,
      ).toBeNull();
    });

    test("asks the memory by the GitHub id it is linked under", () => {
      const asked: string[] = [];
      createGetProduct({
        repository: {
          findById: () => ({ ...PRODUCT, extension }),
          listRepositoryChecks: () => new Map(),
        },
        configs: configsOf(undefined),
        extensionChecks: {
          last: (githubId) => {
            asked.push(githubId);
            return undefined;
          },
        },
      })("product-a");

      expect(asked).toEqual(["R_kit"]);
    });
  });

  test("tells that the config file is missing when the last read says so", () => {
    const detail = setUp(configsOf({ kind: "missing" }))("product-a");

    expect(detail?.repositories.map((row) => row.configMissing)).toEqual([
      true,
      true,
    ]);
  });

  test.each<[string, RepoConfigRead | undefined]>([
    [
      "present",
      {
        kind: "present",
        config: {
          setup: [],
          checks: [{ name: "test", run: "bun test" }],
          prTemplate: null,
          protectedPaths: [],
          workflowChanges: "hold",
        },
      },
    ],
    ["invalid", { kind: "invalid", issues: { items: [], omitted: 0 } }],
    ["not read", undefined],
  ])(
    "does not tell it is missing when the config file is %s",
    (_case, read) => {
      const detail = setUp(configsOf(read))("product-a");

      expect(detail?.repositories[0]?.configMissing).toBe(false);
    },
  );

  test("shows a config file that does not fit the shape", () => {
    const issues = { items: [{ kind: "json" } as const], omitted: 0 };

    const detail = setUp(configsOf({ kind: "invalid", issues }))("product-a");

    expect(detail?.repositories[0]?.blocker).toEqual({
      kind: "invalid_config",
      issues,
    });
  });

  test("shows the denial of the last check of the repository", () => {
    const detail = setUp(configsOf(undefined), {
      result: "no_push",
      checkedAt: CHECKED_AT,
    })("product-a");

    expect(detail?.repositories[0]?.blocker).toEqual({
      kind: "access",
      reason: "no_push",
      checkedAt: CHECKED_AT,
    });
  });

  test("does not tell the config file is missing while the repository cannot be used", () => {
    const detail = setUp(configsOf({ kind: "missing" }), {
      result: "archived",
      checkedAt: CHECKED_AT,
    })("product-a");

    expect(detail?.repositories[0]?.configMissing).toBe(false);
  });

  test("returns undefined for an unknown id", () => {
    expect(setUp()("product-x")).toBeUndefined();
  });
});
