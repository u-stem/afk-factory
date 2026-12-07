import { describe, expect, test } from "bun:test";

import {
  glanceOf,
  readPreparationEntries,
} from "@/server/application/preparation-entries";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");

function row(
  productId: string,
  fullName: string,
  githubId: string | null = null,
): StoredRepository {
  return { id: `${productId}-${fullName}`, productId, fullName, githubId };
}

function attempt(
  id: string,
  fullName: string,
  overrides: Partial<Preparation> = {},
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: { fullName, githubId: null },
      trigger: "human",
      baseSha: null,
      now: NOW,
    }),
    ...overrides,
  };
}

function read(options: {
  readonly products?: readonly string[];
  readonly rows: readonly StoredRepository[];
  readonly attempts: readonly Preparation[];
}) {
  const reads = { list: 0, rows: 0, latest: 0 };
  const entries = readPreparationEntries({
    products: {
      list: () => {
        reads.list += 1;
        return (options.products ?? ["product-a", "product-b"]).map((id) => ({
          id,
          name: id,
          repositories: [],
        }));
      },
      listRegisteredRepositories: () => {
        reads.rows += 1;
        return options.rows;
      },
    },
    preparations: {
      latest: (repository) => {
        reads.latest += 1;
        return latestOf(options.attempts, repository);
      },
    },
  });
  return { entries, reads };
}

describe("readPreparationEntries", () => {
  test("reads the products and the rows once", () => {
    const { reads } = read({
      rows: [row("product-a", "acme/web"), row("product-a", "acme/api")],
      attempts: [],
    });

    expect({ list: reads.list, rows: reads.rows }).toEqual({
      list: 1,
      rows: 1,
    });
  });

  test("reads the latest attempt once per repository", () => {
    const { reads } = read({
      rows: [
        row("product-a", "acme/web"),
        row("product-b", "acme/web"),
        row("product-a", "acme/api"),
      ],
      attempts: [],
    });

    expect(reads.latest).toBe(2);
  });

  test("ranks a row by the creation order of its product", () => {
    const { entries } = read({
      rows: [row("product-b", "acme/web"), row("product-a", "acme/api")],
      attempts: [],
    });

    expect(entries.map((entry) => entry.rank)).toEqual([1, 0]);
  });

  test("ranks a row of an unlisted product last", () => {
    const { entries } = read({
      products: ["product-a"],
      rows: [row("product-gone", "acme/web")],
      attempts: [],
    });

    expect(entries[0]?.rank).toBe(Number.POSITIVE_INFINITY);
  });

  test("gives a repository's rows the same latest attempt", () => {
    const { entries } = read({
      rows: [row("product-a", "acme/web"), row("product-b", "acme/web")],
      attempts: [attempt("prep-1", "acme/web", { state: "failed" })],
    });

    expect(entries.map((entry) => entry.latest?.id)).toEqual([
      "prep-1",
      "prep-1",
    ]);
  });
});

describe("glanceOf", () => {
  function glance(
    rows: readonly StoredRepository[],
    attempts: readonly Preparation[],
  ) {
    return glanceOf(read({ rows, attempts }).entries);
  }

  test("tells a draft that a person asked for and that has not started", () => {
    expect(
      glance([row("product-a", "acme/web")], [attempt("p1", "acme/web")])
        .requestedDraft,
    ).toBe(true);
  });

  test("does not count a queued draft the factory asked for", () => {
    expect(
      glance(
        [row("product-a", "acme/web")],
        [attempt("p1", "acme/web", { trigger: "auto" })],
      ).requestedDraft,
    ).toBe(false);
  });

  test("tells a verification that waits to start", () => {
    expect(
      glance(
        [row("product-a", "acme/web")],
        [attempt("p1", "acme/web", { state: "verify_queued" })],
      ).queuedVerification,
    ).toBe(true);
  });

  test("counts a repository registered in two products once in review", () => {
    expect(
      glance(
        [row("product-a", "acme/web"), row("product-b", "acme/web")],
        [attempt("p1", "acme/web", { state: "in_review" })],
      ).inReviewCount,
    ).toBe(1);
  });

  test("counts each repository in review", () => {
    expect(
      glance(
        [row("product-a", "acme/web"), row("product-a", "acme/api")],
        [
          attempt("p1", "acme/web", { state: "in_review" }),
          attempt("p2", "acme/api", { state: "in_review" }),
        ],
      ).inReviewCount,
    ).toBe(2);
  });

  test.each([
    ["drafting", { state: "drafting", baseSha: "a".repeat(40) }, "drafting"],
    ["verifying", { state: "verifying" }, "verifying"],
    ["a queued draft", { state: "drafting", baseSha: null }, null],
    ["awaiting approval", { state: "awaiting_approval" }, null],
    ["in review", { state: "in_review" }, null],
  ] as const)("tells which flow holds the slot (%s)", (_case, change, held) => {
    expect(
      glance(
        [row("product-a", "acme/web")],
        [attempt("p1", "acme/web", change)],
      ).holdingSlot,
    ).toBe(held);
  });

  test("looks at the latest attempt only", () => {
    expect(
      glance(
        [row("product-a", "acme/web")],
        [
          attempt("p1", "acme/web", { state: "verifying" }),
          attempt("p2", "acme/web", { state: "dismissed" }),
        ],
      ).holdingSlot,
    ).toBeNull();
  });

  test("shows nothing for a repository without an attempt", () => {
    expect(glance([row("product-a", "acme/web")], [])).toEqual({
      requestedDraft: false,
      queuedVerification: false,
      inReviewCount: 0,
      holdingSlot: null,
    });
  });
});
