import { describe, expect, test } from "bun:test";

import { createDismissPreparation } from "@/server/application/dismiss-preparation";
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
  const dismiss = createDismissPreparation({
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
  return { dismiss, updates };
}

const AWAITING = attempt({ state: "awaiting_approval", version: 1 });
const SHOWN = { preparationId: "p1", version: 1 };

describe("createDismissPreparation", () => {
  test("dismisses the shown draft", () => {
    const { dismiss, updates } = setUp({ latest: AWAITING });

    dismiss("product-1", "r1", SHOWN);

    expect(updates).toEqual([
      [
        "p1",
        "awaiting_approval",
        { state: "dismissed", finishedAt: NOW, updatedAt: NOW },
      ],
    ]);
  });

  test("returns ok after dismissing", () => {
    const { dismiss } = setUp({ latest: AWAITING });

    expect(dismiss("product-1", "r1", SHOWN)).toEqual({ ok: true });
  });

  test.each([
    ["failed", attempt({ state: "failed", version: 1 })],
    ["drafting", attempt({ state: "drafting", version: 1 })],
    ["another version", attempt({ state: "awaiting_approval", version: 2 })],
    ["no attempt", undefined],
  ])("refuses %s", (_case, latest) => {
    const { dismiss, updates } = setUp({ latest });

    const result = dismiss("product-1", "r1", SHOWN);

    expect({ result, updates }).toEqual({
      result: { ok: false, reason: "stale" },
      updates: [],
    });
  });

  test("refuses when another operation already changed the draft", () => {
    const { dismiss } = setUp({ latest: AWAITING, updateSucceeds: false });

    expect(dismiss("product-1", "r1", SHOWN)).toEqual({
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
      const { dismiss } = setUp({ latest: AWAITING });

      expect(dismiss(productId, repositoryId, SHOWN)).toEqual({
        ok: false,
        reason: "not_found",
      });
    },
  );
});
