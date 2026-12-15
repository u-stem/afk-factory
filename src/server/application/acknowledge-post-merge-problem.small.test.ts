import { describe, expect, test } from "bun:test";

import { createAcknowledgePostMergeProblem } from "@/server/application/acknowledge-post-merge-problem";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-14T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Title",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "done",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

function setUp(options: { exists?: boolean } = {}) {
  const marks: { id: string; seen: string; at: Date }[] = [];
  const acknowledge = createAcknowledgePostMergeProblem({
    workItems: {
      findById: (id) =>
        options.exists === false || id !== ITEM.id ? undefined : ITEM,
    },
    store: {
      markProblemSeen: (id, seen, at) => {
        marks.push({ id, seen, at });
        return true;
      },
    },
    clock: { now: () => NOW },
  });
  return { acknowledge, marks };
}

describe("createAcknowledgePostMergeProblem", () => {
  test("marks the problem that the person saw, at the time of the press", () => {
    const { acknowledge, marks } = setUp();

    acknowledge("item-1", { seen: "ci_failed" });

    expect(marks).toEqual([{ id: "item-1", seen: "ci_failed", at: NOW }]);
  });

  test("succeeds after marking", () => {
    const { acknowledge } = setUp();

    expect(acknowledge("item-1", { seen: "ci_failed" })).toEqual({ ok: true });
  });

  test("answers not found for an item that does not exist", () => {
    const { acknowledge } = setUp({ exists: false });

    expect(acknowledge("item-1", { seen: "ci_failed" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("writes nothing for an item that does not exist", () => {
    const { acknowledge, marks } = setUp({ exists: false });

    acknowledge("item-1", { seen: "ci_failed" });

    expect(marks).toEqual([]);
  });
});
