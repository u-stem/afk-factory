import { describe, expect, test } from "bun:test";

import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { createPreparationViewOf } from "@/server/application/preparation-views";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");

function row(
  productId: string,
  fullName: string,
  githubId: string | null,
): StoredRepository {
  return { id: `${productId}-${fullName}`, productId, fullName, githubId };
}

function attempt(
  id: string,
  githubId: string | null,
  fullName: string,
  state: Preparation["state"],
): Preparation {
  return {
    ...newAttempt({
      id,
      repository: { githubId, fullName },
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    state,
  };
}

function setUp(options: {
  readonly rows: readonly StoredRepository[];
  readonly attempts: readonly Preparation[];
  readonly missingConfigs?: readonly string[];
}) {
  const reads = { rows: 0, latest: 0 };
  const viewOf = createPreparationViewOf({
    preparations: {
      latest: (repository) => {
        reads.latest += 1;
        return latestOf(options.attempts, repository);
      },
    },
    configs: {
      last: (repository) => {
        const read: RepoConfigRead = { kind: "missing" };
        return options.missingConfigs?.includes(repository) === true
          ? { sha: "b".repeat(40), read }
          : undefined;
      },
    },
    rows: () => {
      reads.rows += 1;
      return options.rows;
    },
  });
  return { viewOf, reads };
}

describe("createPreparationViewOf", () => {
  test("reads nothing until a view is asked for", () => {
    const { reads } = setUp({ rows: [], attempts: [] });

    expect(reads).toEqual({ rows: 0, latest: 0 });
  });

  test("reads the rows once and the latest attempt once for a repeated question", () => {
    const { viewOf, reads } = setUp({
      rows: [row("product-a", "acme/web", "R_1")],
      attempts: [attempt("prep-1", "R_1", "acme/web", "drafting")],
    });

    viewOf("product-a", "acme/web");
    viewOf("product-a", "acme/web");

    expect(reads).toEqual({ rows: 1, latest: 1 });
  });

  test("remembers that a product lacks a repository", () => {
    const { viewOf, reads } = setUp({
      rows: [row("product-a", "acme/web", "R_1")],
      attempts: [],
    });

    viewOf("product-b", "acme/web");
    viewOf("product-b", "acme/web");

    expect(reads).toEqual({ rows: 1, latest: 0 });
  });

  test("shows nothing when the product is not decided", () => {
    const { viewOf } = setUp({
      rows: [row("product-a", "acme/web", "R_1")],
      attempts: [attempt("prep-1", "R_1", "acme/web", "drafting")],
    });

    expect(viewOf(null, "acme/web")).toBeNull();
  });

  test("shows the attempt of the row of the product asked for", () => {
    const { viewOf } = setUp({
      rows: [
        row("product-a", "acme/web", "R_1"),
        row("product-b", "acme/web", "R_9"),
      ],
      attempts: [
        attempt("prep-a", "R_1", "acme/web", "drafting"),
        attempt("prep-b", "R_9", "acme/web", "failed"),
      ],
    });

    expect([
      viewOf("product-a", "acme/web")?.kind,
      viewOf("product-b", "acme/web")?.kind,
    ]).toEqual(["drafting", "failed"]);
  });

  test("shows nothing for a repository the product does not have", () => {
    const { viewOf } = setUp({
      rows: [row("product-a", "acme/web", "R_1")],
      attempts: [attempt("prep-1", "R_1", "acme/web", "drafting")],
    });

    expect(viewOf("product-b", "acme/web")).toBeNull();
  });

  test("reads the config memory by the repository name", () => {
    const { viewOf } = setUp({
      rows: [row("product-a", "acme/web", "R_1")],
      attempts: [attempt("prep-1", "R_1", "acme/web", "done")],
      missingConfigs: ["acme/web"],
    });

    expect(viewOf("product-a", "acme/web")?.kind).toBe("config_missing");
  });
});
