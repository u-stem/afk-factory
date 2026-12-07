import { describe, expect, test } from "bun:test";

import { createGetProduct } from "@/server/application/get-product";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { type CiFinding, ciFindingsKey } from "@/server/domain/ci-exposure";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { Product } from "@/server/domain/product";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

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

// repository-b だけに、案作りの試みがある。
const DRAFTING: Preparation = newAttempt({
  id: "prep-1",
  repository: { fullName: "acme/blog-api", githubId: "R_2" },
  trigger: "human",
  baseSha: null,
  now: CREATED_AT,
});

// 設定のファイルの確かめの記憶。read が undefined なら、まだ読んでいない。
function configsOf(read: RepoConfigRead | undefined) {
  return {
    last: () =>
      read === undefined ? undefined : { sha: "a".repeat(40), read },
  };
}

function setUp(
  configs = configsOf(undefined),
  rows: readonly Preparation[] = [DRAFTING],
  lastCheck: RepositoryCheck | null = null,
) {
  return createGetProduct({
    repository: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
      findRepository: (_productId, fullName) => {
        const stored = PRODUCT.repositories.find(
          (repository) => repository.fullName === fullName,
        );
        return stored === undefined
          ? undefined
          : { ...stored, productId: PRODUCT.id, lastCheck: lastCheck };
      },
    },
    ciRecords: { listByProduct: () => RECORDS },
    preparations: { latest: (repository) => latestOf(rows, repository) },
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
          preparation: null,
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
          preparation: { kind: "drafting", queued: true },
          blocker: null,
        },
      ],
    });
  });

  test("offers a draft to a repository without an attempt whose config file is missing", () => {
    const detail = setUp(configsOf({ kind: "missing" }), [])("product-a");

    expect(detail?.repositories[0]?.preparation).toEqual({ kind: "no_draft" });
  });

  test("shows a config file that does not fit the shape", () => {
    const issues = { items: [{ kind: "json" } as const], omitted: 0 };

    const detail = setUp(
      configsOf({ kind: "invalid", issues }),
      [],
    )("product-a");

    expect(detail?.repositories[0]?.blocker).toEqual({
      kind: "invalid_config",
      issues,
    });
  });

  test("shows the denial of the last check of the repository", () => {
    const detail = setUp(configsOf(undefined), [], {
      result: "no_push",
      checkedAt: CHECKED_AT,
    })("product-a");

    expect(detail?.repositories[0]?.blocker).toEqual({
      kind: "access",
      reason: "no_push",
      checkedAt: CHECKED_AT,
    });
  });

  test("hides the offer to draft while the repository cannot be used", () => {
    const detail = setUp(configsOf({ kind: "missing" }), [], {
      result: "archived",
      checkedAt: CHECKED_AT,
    })("product-a");

    expect(detail?.repositories[0]?.preparation).toBeNull();
  });

  test("returns undefined for an unknown id", () => {
    expect(setUp()("product-x")).toBeUndefined();
  });

  test("shows a missing config file after done", () => {
    const done: Preparation = {
      ...DRAFTING,
      state: "done",
      baseSha: "a".repeat(40),
    };

    const detail = setUp(configsOf({ kind: "missing" }), [done])("product-a");

    expect(detail?.repositories[1]?.preparation).toEqual({
      kind: "config_missing",
      id: "prep-1",
      version: 0,
    });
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
  ])("shows nothing after done when the config file is %s", (_case, read) => {
    const done: Preparation = {
      ...DRAFTING,
      state: "done",
      baseSha: "a".repeat(40),
    };

    const detail = setUp(configsOf(read), [done])("product-a");

    expect(detail?.repositories[1]?.preparation).toBeNull();
  });
});
