import { describe, expect, test } from "bun:test";

import { createGetProduct } from "@/server/application/get-product";
import type { CiRepositoryRecord } from "@/server/application/ports/ci-exposure-records";
import { type CiFinding, ciFindingsKey } from "@/server/domain/ci-exposure";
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

function setUp() {
  return createGetProduct({
    repository: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
    },
    ciRecords: { listByProduct: () => RECORDS },
    preparations: { list: () => [DRAFTING] },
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
        },
      ],
    });
  });

  test("returns undefined for an unknown id", () => {
    expect(setUp()("product-x")).toBeUndefined();
  });
});
