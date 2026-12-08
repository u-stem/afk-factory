import { describe, expect, test } from "bun:test";

import type { ProductListItem } from "@/server/application/ports/product-repository";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { readPreparationEntries } from "@/server/application/preparation-entries";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { listPreparationSignals } from "@/server/application/preparation-signals";
import type { ConfigDraft } from "@/server/domain/config-draft";
import type { StoredRepository } from "@/server/domain/repository-identity";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");

const DRAFT: ConfigDraft = {
  setup: [],
  checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
  prTemplate: null,
  protectedPaths: [],
  excluded: [],
  removedChecks: [],
  reviewPoints: [],
  claudeMd: null,
};

function row(
  id: string,
  productId: string,
  fullName: string,
  githubId: string | null = null,
): StoredRepository {
  return { id, productId, fullName, githubId };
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
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    ...overrides,
  };
}

function signalsOf(options: {
  readonly products?: readonly string[];
  readonly registered: readonly StoredRepository[];
  readonly preparations: readonly Preparation[];
  readonly missingConfigs?: readonly string[];
}) {
  const products: ProductListItem[] = (
    options.products ?? ["product-a", "product-b"]
  ).map((id) => ({ id, name: `Name of ${id}`, repositories: [] }));
  const entries = readPreparationEntries({
    products: {
      list: () => products,
      listRegisteredRepositories: () => options.registered,
    },
    preparations: {
      latest: (repository) => latestOf(options.preparations, repository),
    },
  });
  return listPreparationSignals(entries, {
    last: (repository) => {
      const read: RepoConfigRead = { kind: "missing" };
      return options.missingConfigs?.includes(repository) === true
        ? { sha: "b".repeat(40), read }
        : undefined;
    },
  });
}

describe("listPreparationSignals", () => {
  test("signals a draft that awaits approval, keyed by the attempt and its version", () => {
    const signals = signalsOf({
      registered: [row("r1", "product-a", "acme/web")],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "awaiting_approval",
          version: 2,
          draft: DRAFT,
        }),
      ],
    });

    expect(signals).toEqual([
      {
        key: "draft:prep-1:2",
        kind: "draft_awaiting_approval",
        repository: "acme/web",
        productId: "product-a",
      },
    ]);
  });

  test("signals a draft that bounced back with a new version as a new condition", () => {
    const keyOf = (version: number) =>
      signalsOf({
        registered: [row("r1", "product-a", "acme/web")],
        preparations: [
          attempt("prep-1", "acme/web", {
            state: "awaiting_approval",
            version,
            draft: DRAFT,
          }),
        ],
      })[0]?.key;

    expect(keyOf(1)).not.toBe(keyOf(2));
  });

  test("signals a failed draft, keyed by the attempt", () => {
    const signals = signalsOf({
      registered: [row("r1", "product-a", "acme/web")],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "failed",
          failureKind: "timed_out",
        }),
      ],
    });

    expect(signals).toEqual([
      {
        key: "draft_failed:prep-1",
        kind: "draft_failed",
        repository: "acme/web",
        productId: "product-a",
      },
    ]);
  });

  test.each([
    ["drafting", { state: "drafting" }],
    ["verify queued", { state: "verify_queued" }],
    ["verifying", { state: "verifying" }],
    ["dismissed", { state: "dismissed" }],
    ["done", { state: "done" }],
    ["discarded", { state: "discarded" }],
    ["awaiting without a draft", { state: "awaiting_approval" }],
  ] as const)(
    "signals nothing for a preparation that is %s",
    (_case, change) => {
      const signals = signalsOf({
        registered: [row("r1", "product-a", "acme/web")],
        preparations: [attempt("prep-1", "acme/web", change)],
      });

      expect(signals).toEqual([]);
    },
  );

  test("signals nothing for a repository without an attempt", () => {
    expect(
      signalsOf({
        registered: [row("r1", "product-a", "acme/web")],
        preparations: [],
        missingConfigs: ["acme/web"],
      }),
    ).toEqual([]);
  });

  test("signals only the latest attempt of a repository", () => {
    const signals = signalsOf({
      registered: [row("r1", "product-a", "acme/web")],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "failed",
          failureKind: "timed_out",
        }),
        attempt("prep-2", "acme/web", { state: "drafting" }),
      ],
    });

    expect(signals).toEqual([]);
  });

  test("links a repository registered in several products to the earliest product", () => {
    const signals = signalsOf({
      products: ["product-a", "product-b"],
      registered: [
        row("r2", "product-b", "acme/web", "R_1"),
        row("r1", "product-a", "acme/web", "R_1"),
      ],
      preparations: [
        attempt("prep-1", "acme/web", {
          githubId: "R_1",
          state: "awaiting_approval",
          draft: DRAFT,
        }),
      ],
    });

    expect(signals.map((signal) => signal.productId)).toEqual(["product-a"]);
  });

  test("signals a repository once even when the products name it differently", () => {
    const signals = signalsOf({
      products: ["product-a", "product-b"],
      registered: [
        row("r2", "product-b", "acme/Web"),
        row("r1", "product-a", "acme/web"),
      ],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "awaiting_approval",
          draft: DRAFT,
        }),
      ],
    });

    expect(signals.map((signal) => signal.repository)).toEqual(["acme/web"]);
  });

  test("ranks a row of a product that is not listed after the listed ones", () => {
    const signals = signalsOf({
      products: ["product-a"],
      registered: [
        row("r2", "product-gone", "acme/web"),
        row("r1", "product-a", "acme/web"),
      ],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "awaiting_approval",
          draft: DRAFT,
        }),
      ],
    });

    expect(signals.map((signal) => signal.productId)).toEqual(["product-a"]);
  });

  test("keeps the first row when a repository appears again in a later product", () => {
    const signals = signalsOf({
      products: ["product-a", "product-b"],
      registered: [
        row("r1", "product-a", "acme/web"),
        row("r2", "product-b", "acme/web"),
      ],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "awaiting_approval",
          draft: DRAFT,
        }),
      ],
    });

    expect(signals.map((signal) => signal.productId)).toEqual(["product-a"]);
  });

  test("lists the repositories in name order", () => {
    const signals = signalsOf({
      registered: [
        row("r1", "product-a", "acme/api"),
        row("r2", "product-a", "acme/web"),
      ],
      preparations: [
        attempt("prep-1", "acme/web", {
          state: "failed",
          failureKind: "timed_out",
        }),
        attempt("prep-2", "acme/api", {
          state: "awaiting_approval",
          draft: DRAFT,
        }),
      ],
    });

    expect(signals.map((signal) => signal.repository)).toEqual([
      "acme/api",
      "acme/web",
    ]);
  });
});
