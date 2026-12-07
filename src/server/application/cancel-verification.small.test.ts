import { describe, expect, test } from "bun:test";

import { createCancelVerification } from "@/server/application/cancel-verification";
import type { PreparationChange } from "@/server/application/ports/preparation-records";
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
  const cancel = createCancelVerification({
    products: { findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined) },
    preparations: {
      list: () => (options.latest === undefined ? [] : [options.latest]),
      update: (id, from, change) => {
        updates.push([id, from, change]);
        return options.updateSucceeds ?? true;
      },
    },
    clock: { now: () => NOW },
  });
  return { cancel, updates };
}

const QUEUED = attempt({ state: "verify_queued", version: 1 });
const SHOWN = { preparationId: "p1", version: 1 };

describe("createCancelVerification", () => {
  test("returns the queued verification to awaiting approval with the next version", () => {
    const { cancel, updates } = setUp({ latest: QUEUED });

    cancel("product-1", "r1", SHOWN);

    expect(updates).toEqual([
      [
        "p1",
        "verify_queued",
        { state: "awaiting_approval", version: 2, updatedAt: NOW },
      ],
    ]);
  });

  test("returns ok after cancelling", () => {
    const { cancel } = setUp({ latest: QUEUED });

    expect(cancel("product-1", "r1", SHOWN)).toEqual({ ok: true });
  });

  test.each([
    ["awaiting_approval", attempt({ state: "awaiting_approval", version: 1 })],
    ["verifying", attempt({ state: "verifying", version: 1 })],
    ["another version", attempt({ state: "verify_queued", version: 2 })],
    ["no attempt", undefined],
  ])("refuses %s", (_case, latest) => {
    const { cancel, updates } = setUp({ latest });

    const result = cancel("product-1", "r1", SHOWN);

    expect({ result, updates }).toEqual({
      result: { ok: false, reason: "stale" },
      updates: [],
    });
  });

  test("refuses when another operation already changed the attempt", () => {
    const { cancel } = setUp({ latest: QUEUED, updateSucceeds: false });

    expect(cancel("product-1", "r1", SHOWN)).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  test.each([
    ["repository", "product-1", "nope"],
    ["product", "nope", "r1"],
  ])(
    "returns not_found for an unknown %s",
    (_case, productId, repositoryId) => {
      const { cancel } = setUp({ latest: QUEUED });

      expect(cancel(productId, repositoryId, SHOWN)).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
  );
});
