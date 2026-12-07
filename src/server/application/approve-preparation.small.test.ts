import { describe, expect, test } from "bun:test";

import { createApprovePreparation } from "@/server/application/approve-preparation";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
import type { ApprovedConfig } from "@/server/domain/config-draft";
import type { PreparationNotice } from "@/server/domain/preparation-verification";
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
const CONFIG: ApprovedConfig = {
  setup: ["bun install"],
  checks: [{ name: "test", run: "bun test" }],
  prTemplate: null,
  protectedPaths: [],
};
const PUBLISH_FAILED: PreparationNotice = {
  kind: "publish_failed",
  reason: "push_failed",
  detail: null,
};
const LEFTOVER: PreparationNotice = {
  kind: "leftover",
  phase: "setup",
  paths: [],
  truncated: false,
};
const COMMIT = "c".repeat(40);

function attempt(change: Partial<Preparation>): Preparation {
  return {
    ...newAttempt({
      id: "p1",
      repository: WEB,
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    ...change,
  };
}

function setUp(options: {
  readonly latest: Preparation | undefined;
  readonly updateSucceeds?: boolean;
}) {
  const updates: [string, string, PreparationChange][] = [];
  const started = { count: 0 };
  const approve = createApprovePreparation({
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    preparations: {
      list: () => (options.latest === undefined ? [] : [options.latest]),
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return options.updateSucceeds ?? true;
      },
    },
    clock: { now: () => NOW },
    onMayStart: () => {
      started.count += 1;
    },
  });
  return { approve, updates, started };
}

const AWAITING = attempt({ state: "awaiting_approval", version: 1 });
const SHOWN = { preparationId: "p1", version: 1 };

describe("createApprovePreparation", () => {
  test("queues the verification with the approved config", () => {
    const { approve, updates } = setUp({ latest: AWAITING });

    approve("product-1", "r1", SHOWN, CONFIG);

    expect(updates).toEqual([
      [
        "p1",
        "awaiting_approval",
        {
          state: "verify_queued",
          approval: CONFIG,
          notice: null,
          verifiedSha: null,
          commitSha: null,
          branch: null,
          verification: null,
          updatedAt: NOW,
        },
      ],
    ]);
  });

  test("returns ok and asks the factory to check for a start", () => {
    const { approve, started } = setUp({ latest: AWAITING });

    const result = approve("product-1", "r1", SHOWN, CONFIG);

    expect({ result, started: started.count }).toEqual({
      result: { ok: true },
      started: 1,
    });
  });

  test("keeps the commit when only the publish failed and the config is the same", () => {
    const latest = attempt({
      state: "awaiting_approval",
      version: 1,
      approval: { ...CONFIG, checks: [...CONFIG.checks] },
      notice: PUBLISH_FAILED,
      commitSha: COMMIT,
      verifiedSha: "b".repeat(40),
      branch: "afk-factory/config",
    });
    const { approve, updates } = setUp({ latest });

    approve("product-1", "r1", SHOWN, CONFIG);

    expect(updates[0]?.[2]).toEqual({
      state: "verify_queued",
      approval: CONFIG,
      notice: null,
      updatedAt: NOW,
    });
  });

  test("keeps the commands of the verification when only the publish failed and the config is the same", () => {
    const latest = attempt({
      state: "awaiting_approval",
      version: 1,
      approval: CONFIG,
      notice: PUBLISH_FAILED,
      commitSha: COMMIT,
      verifiedSha: "b".repeat(40),
    });
    const { approve, updates } = setUp({ latest });

    approve("product-1", "r1", SHOWN, CONFIG);

    expect(updates[0]?.[2]).not.toHaveProperty("verification");
  });

  test.each([
    ["the setup changed", { ...CONFIG, setup: [] }, PUBLISH_FAILED, COMMIT],
    [
      "a check changed",
      { ...CONFIG, checks: [{ name: "test", run: "bun run test" }] },
      PUBLISH_FAILED,
      COMMIT,
    ],
    ["the notice is another kind", CONFIG, LEFTOVER, COMMIT],
    ["there is no commit", CONFIG, PUBLISH_FAILED, null],
  ])("drops the commit when %s", (_case, config, notice, commitSha) => {
    const latest = attempt({
      state: "awaiting_approval",
      version: 1,
      approval: CONFIG,
      notice,
      commitSha,
      verifiedSha: "b".repeat(40),
      branch: "afk-factory/config",
    });
    const { approve, updates } = setUp({ latest });

    approve("product-1", "r1", SHOWN, config);

    expect(updates[0]?.[2]).toMatchObject({
      verification: null,
      verifiedSha: null,
      commitSha: null,
      branch: null,
    });
  });

  test.each([
    ["failed", attempt({ state: "failed", version: 1 })],
    ["verify_queued", attempt({ state: "verify_queued", version: 1 })],
    ["another version", attempt({ state: "awaiting_approval", version: 2 })],
    ["no attempt", undefined],
  ])("refuses %s", (_case, latest) => {
    const { approve, updates, started } = setUp({ latest });

    const result = approve("product-1", "r1", SHOWN, CONFIG);

    expect({ result, updates, started: started.count }).toEqual({
      result: { ok: false, reason: "stale" },
      updates: [],
      started: 0,
    });
  });

  test("refuses another attempt", () => {
    const { approve } = setUp({ latest: AWAITING });

    expect(
      approve("product-1", "r1", { preparationId: "p2", version: 1 }, CONFIG),
    ).toEqual({ ok: false, reason: "stale" });
  });

  test("refuses when another operation already changed the attempt", () => {
    const { approve, started } = setUp({
      latest: AWAITING,
      updateSucceeds: false,
    });

    const result = approve("product-1", "r1", SHOWN, CONFIG);

    expect({ result, started: started.count }).toEqual({
      result: { ok: false, reason: "stale" },
      started: 0,
    });
  });

  test.each([
    ["repository", "product-1", "nope"],
    ["product", "nope", "r1"],
  ])(
    "returns not_found for an unknown %s",
    (_case, productId, repositoryId) => {
      const { approve } = setUp({ latest: AWAITING });

      expect(approve(productId, repositoryId, SHOWN, CONFIG)).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
  );
});
