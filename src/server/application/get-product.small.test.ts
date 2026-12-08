import { describe, expect, test } from "bun:test";

import { createGetProduct } from "@/server/application/get-product";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { type CiFinding, ciFindingsKey } from "@/server/domain/ci-exposure";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { Product } from "@/server/domain/product";

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  repositories: [
    { id: "repository-a", fullName: "acme/blog-web", githubId: null },
    { id: "repository-b", fullName: "acme/blog-api", githubId: "R_2" },
  ],
  workItemCount: 0,
};

// repository-b だけを調べてあり、判断が要る。repository-a の記録はない。
const RECORDS = new Map<string, CiRepositoryRecord>([
  [
    "repository-b",
    {
      repository: {
        id: "repository-b",
        productId: "product-a",
        fullName: "acme/blog-api",
        githubId: "R_2",
      },
      check: {
        findings: [NPM_TOKEN],
        checkedAt: CHECKED_AT,
        actionsEnabled: true,
      },
      acceptance: null,
    },
  ],
]);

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
    ciRecords: { listByProduct: () => RECORDS },
    configs,
  });
}

describe("createGetProduct", () => {
  test("returns the product with the CI state of each repository", () => {
    expect(setUp()("product-a")).toEqual({
      ...PRODUCT,
      repositories: [
        {
          id: "repository-a",
          fullName: "acme/blog-web",
          githubId: null,
          ci: {
            state: "unchecked",
            findings: [],
            findingsKey: ciFindingsKey([]),
            checkedAt: null,
            acceptedAt: null,
          },
          configMissing: false,
          blocker: null,
        },
        {
          id: "repository-b",
          fullName: "acme/blog-api",
          githubId: "R_2",
          ci: {
            state: "needs_decision",
            findings: [NPM_TOKEN],
            findingsKey: ciFindingsKey([NPM_TOKEN]),
            checkedAt: CHECKED_AT,
            acceptedAt: null,
          },
          configMissing: false,
          blocker: null,
        },
      ],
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
