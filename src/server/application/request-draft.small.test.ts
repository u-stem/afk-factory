import { describe, expect, test } from "bun:test";

import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { createRequestDraft } from "@/server/application/request-draft";
import type { Product } from "@/server/domain/product";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const WEB = { id: "r1", fullName: "acme/web", githubId: "R_1" };
const PRODUCT: Product = {
  id: "product-1",
  name: "ストア",
  createdAt: NOW,
  updatedAt: NOW,
  repositories: [WEB],
  workItemCount: 0,
};

const EXISTING: Preparation = newAttempt({
  id: "p1",
  repository: WEB,
  trigger: "auto",
  baseSha: "a".repeat(40),
  now: NOW,
});

function setUp(options: {
  readonly rows?: readonly Preparation[];
  /** 設定のファイルの確かめの記憶。省けば、まだ読んでいない。 */
  readonly configRead?: RepoConfigRead;
}) {
  const added: Preparation[] = [];
  const asked = { count: 0 };
  const requestDraft = createRequestDraft({
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    preparations: {
      latest: (repository) => latestOf(options.rows ?? [], repository),
      add: (row) => {
        added.push(row);
      },
    },
    configs: {
      last: () =>
        options.configRead === undefined
          ? undefined
          : { sha: "a".repeat(40), read: options.configRead },
    },
    clock: { now: () => NOW },
    ids: { generate: () => "next" },
    onMayStart: () => {
      asked.count += 1;
    },
  });
  return { requestDraft, added, asked };
}

describe("createRequestDraft", () => {
  test("queues a human attempt for a repository without an attempt whose config file is missing", () => {
    const { requestDraft, added } = setUp({ configRead: { kind: "missing" } });

    requestDraft("product-1", "r1");

    expect(added).toEqual([
      newAttempt({
        id: "next",
        repository: WEB,
        trigger: "human",
        baseSha: null,
        now: NOW,
      }),
    ]);
  });

  test("answers ok", () => {
    const { requestDraft } = setUp({ configRead: { kind: "missing" } });

    expect(requestDraft("product-1", "r1")).toEqual({ ok: true });
  });

  test("asks the factory to check whether it may start", () => {
    const { requestDraft, asked } = setUp({ configRead: { kind: "missing" } });

    requestDraft("product-1", "r1");

    expect(asked.count).toBe(1);
  });

  test("refuses a repository that already has an attempt", () => {
    const { requestDraft, added } = setUp({
      rows: [EXISTING],
      configRead: { kind: "missing" },
    });

    expect(requestDraft("product-1", "r1")).toEqual({
      ok: false,
      reason: "stale",
    });
    expect(added).toEqual([]);
  });

  test("refuses a repository whose config file has not been read", () => {
    const { requestDraft } = setUp({});

    expect(requestDraft("product-1", "r1")).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  test("refuses a repository whose config file exists", () => {
    const { requestDraft } = setUp({
      configRead: { kind: "invalid", issues: { items: [], omitted: 0 } },
    });

    expect(requestDraft("product-1", "r1")).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  test("answers not_found for an unknown repository row", () => {
    const { requestDraft } = setUp({ configRead: { kind: "missing" } });

    expect(requestDraft("product-1", "unknown")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers not_found for an unknown product", () => {
    const { requestDraft } = setUp({ configRead: { kind: "missing" } });

    expect(requestDraft("unknown", "r1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });
});
