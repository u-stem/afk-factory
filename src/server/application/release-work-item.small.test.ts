import { describe, expect, test } from "bun:test";

import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createReleaseWorkItem } from "@/server/application/release-work-item";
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
  const release = createReleaseWorkItem({
    workItems: {
      findById: () => (status === null ? undefined : item(status)),
      setStatus: (id, from, to, change) => {
        written.push({ id, from, to, change });
        return applies;
      },
    },
    clock: { now: () => NOW },
  });
  return { release, written };
}

describe("createReleaseWorkItem", () => {
  test("moves an on_hold item back to todo as a human action", () => {
    const { release, written } = setup("on_hold");

    release("item-1");

    expect(written).toEqual([
      {
        id: "item-1",
        from: "on_hold",
        to: "todo",
        change: { at: NOW, actor: "human", reason: "release", runId: null },
      },
    ]);
  });

  test("returns ok when the item was released", () => {
    expect(setup("on_hold").release("item-1")).toEqual({ ok: true });
  });

  test("returns not_found when the item does not exist", () => {
    expect(setup(null).release("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<WorkItemStatus>([
    "todo",
    "running",
    "paused",
    "in_review",
    "done",
    "canceled",
    "failed",
  ])("returns not_releasable for a %s item without writing", (status) => {
    const { release, written } = setup(status);

    expect(release("item-1")).toEqual({ ok: false, reason: "not_releasable" });
    expect(written).toEqual([]);
  });

  test("returns not_releasable when the status changed before the write", () => {
    expect(setup("on_hold", false).release("item-1")).toEqual({
      ok: false,
      reason: "not_releasable",
    });
  });
});
