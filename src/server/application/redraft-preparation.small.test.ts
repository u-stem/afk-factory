import { describe, expect, test } from "bun:test";

import type { PreparationChange } from "@/server/application/ports/preparation-records";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { createRedraftPreparation } from "@/server/application/redraft-preparation";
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

function attempt(id: string, change: Partial<Preparation>): Preparation {
  return {
    ...newAttempt({
      id,
      repository: WEB,
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    ...change,
  };
}

function setUp(options: {
  readonly latest: Preparation;
  readonly updateSucceeds?: boolean;
  /** 設定のファイルの確かめの記憶。省けば、まだ読んでいない。 */
  readonly configRead?: RepoConfigRead;
}) {
  const added: Preparation[] = [];
  const updates: [string, string, PreparationChange][] = [];
  const asked = { count: 0 };
  const redraft = createRedraftPreparation({
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    preparations: {
      latest: (repository) => latestOf([options.latest], repository),
      add: (row) => {
        added.push(row);
      },
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return options.updateSucceeds ?? true;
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
  return { redraft, added, updates, asked };
}

const FAILED = attempt("p1", { state: "failed", version: 0 });
const AWAITING = attempt("p1", { state: "awaiting_approval", version: 1 });

describe("createRedraftPreparation", () => {
  test("queues a human attempt", () => {
    const { redraft, added } = setUp({ latest: FAILED });

    redraft("product-1", "r1", { preparationId: "p1", version: 0 });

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

  test("dismisses the shown draft before queuing", () => {
    const { redraft, updates } = setUp({ latest: AWAITING });

    redraft("product-1", "r1", { preparationId: "p1", version: 1 });

    expect(updates).toEqual([
      [
        "p1",
        "awaiting_approval",
        { state: "dismissed", finishedAt: NOW, updatedAt: NOW },
      ],
    ]);
  });

  test("leaves a failed attempt as it is", () => {
    const { redraft, updates } = setUp({ latest: FAILED });

    redraft("product-1", "r1", { preparationId: "p1", version: 0 });

    expect(updates).toEqual([]);
  });

  test("asks for a start check", () => {
    const { redraft, asked } = setUp({ latest: FAILED });

    redraft("product-1", "r1", { preparationId: "p1", version: 0 });

    expect(asked.count).toBe(1);
  });

  test("returns ok after queuing", () => {
    const { redraft } = setUp({ latest: FAILED });

    expect(
      redraft("product-1", "r1", { preparationId: "p1", version: 0 }),
    ).toEqual({ ok: true });
  });

  test("refuses an attempt the screen did not show", () => {
    const { redraft } = setUp({ latest: FAILED });

    expect(
      redraft("product-1", "r1", { preparationId: "p0", version: 0 }),
    ).toEqual({ ok: false, reason: "stale" });
  });

  test.each([
    ["drafting", attempt("p1", { state: "drafting", version: 0 }), 0],
    ["another version", attempt("p1", { state: "failed", version: 1 }), 0],
  ])("refuses %s", (_case, latest, shownVersion) => {
    const { redraft, added } = setUp({ latest });

    const result = redraft("product-1", "r1", {
      preparationId: "p1",
      version: shownVersion,
    });

    expect({ result, added }).toEqual({
      result: { ok: false, reason: "stale" },
      added: [],
    });
  });

  test("queues a redraft of a dismissed attempt", () => {
    const { redraft, added } = setUp({
      latest: attempt("p1", { state: "dismissed", version: 0 }),
    });

    redraft("product-1", "r1", { preparationId: "p1", version: 0 });

    expect(added).toHaveLength(1);
  });

  test("refuses when another operation already changed the draft", () => {
    const { redraft, added } = setUp({
      latest: AWAITING,
      updateSucceeds: false,
    });

    const result = redraft("product-1", "r1", {
      preparationId: "p1",
      version: 1,
    });

    expect({ result, added }).toEqual({
      result: { ok: false, reason: "stale" },
      added: [],
    });
  });

  test("refuses a repository that has no attempt", () => {
    const { redraft } = setUp({
      latest: { ...FAILED, githubId: "R_9", fullName: "acme/other" },
    });

    expect(
      redraft("product-1", "r1", { preparationId: "p1", version: 0 }),
    ).toEqual({ ok: false, reason: "stale" });
  });

  test.each([
    ["repository", "product-1", "nope"],
    ["product", "nope", "r1"],
  ])(
    "returns not_found for an unknown %s",
    (_case, productId, repositoryId) => {
      const { redraft } = setUp({ latest: FAILED });

      expect(
        redraft(productId, repositoryId, { preparationId: "p1", version: 0 }),
      ).toEqual({ ok: false, reason: "not_found" });
    },
  );

  test("queues a human attempt after done when the config file is missing", () => {
    const done = attempt("p1", { state: "done", version: 1 });
    const { redraft, added, updates } = setUp({
      latest: done,
      configRead: { kind: "missing" },
    });

    const result = redraft("product-1", "r1", {
      preparationId: "p1",
      version: 1,
    });

    expect([result, added.length, updates]).toEqual([{ ok: true }, 1, []]);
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
    "refuses a redraft after done when the config file is %s",
    (_case, configRead) => {
      const done = attempt("p1", { state: "done", version: 1 });
      const { redraft } = setUp({
        latest: done,
        ...(configRead === undefined ? {} : { configRead }),
      });

      expect(
        redraft("product-1", "r1", { preparationId: "p1", version: 1 }),
      ).toEqual({ ok: false, reason: "stale" });
    },
  );
});
