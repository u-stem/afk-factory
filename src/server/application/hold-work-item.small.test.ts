import { describe, expect, test } from "bun:test";

import { createHoldWorkItem } from "@/server/application/hold-work-item";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-05T09:00:00.000Z");

function item(status: WorkItemStatus): WorkItem {
  return {
    id: "item-1",
    source: "ui",
    number: 12,
    title: "Add search",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

type Written = {
  id: string;
  from: WorkItemStatus;
  to: WorkItemStatus;
  change: StatusChange;
};

/** status が null ならタスクがない。written に setStatus の呼び出しを記録する。 */
function setup(status: WorkItemStatus | null, applies = true) {
  const written: Written[] = [];
  const hold = createHoldWorkItem({
    workItems: {
      findById: () => (status === null ? undefined : item(status)),
      setStatus: (id, from, to, change) => {
        written.push({ id, from, to, change });
        return applies;
      },
    },
    clock: { now: () => NOW },
  });
  return { hold, written };
}

describe("createHoldWorkItem", () => {
  test("moves a todo item to on_hold as a human action", () => {
    const { hold, written } = setup("todo");

    hold("item-1");

    expect(written).toEqual([
      {
        id: "item-1",
        from: "todo",
        to: "on_hold",
        change: { at: NOW, actor: "human", reason: "hold", runId: null },
      },
    ]);
  });

  test("returns ok when the item was held", () => {
    expect(setup("todo").hold("item-1")).toEqual({ ok: true });
  });

  test("returns not_found when the item does not exist", () => {
    expect(setup(null).hold("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<WorkItemStatus>([
    "on_hold",
    "running",
    "paused",
    "in_review",
    "done",
    "canceled",
    "failed",
  ])("returns not_holdable for a %s item without writing", (status) => {
    const { hold, written } = setup(status);

    expect(hold("item-1")).toEqual({ ok: false, reason: "not_holdable" });
    expect(written).toEqual([]);
  });

  test("returns not_holdable when the status changed before the write", () => {
    expect(setup("todo", false).hold("item-1")).toEqual({
      ok: false,
      reason: "not_holdable",
    });
  });
});
