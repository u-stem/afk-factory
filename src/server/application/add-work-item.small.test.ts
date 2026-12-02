import { describe, expect, test } from "bun:test";

import { createAddWorkItem } from "@/server/application/add-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { NewWorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

type Input = Parameters<ReturnType<typeof createAddWorkItem>>[0];

function input(overrides: Partial<Input> = {}): Input {
  return {
    title: "Add a work item",
    kind: "feature",
    description: "",
    ...overrides,
  };
}

// 時刻が固定の Clock と、決まった順に ID を返す IdGenerator で組み立てる。
function setUp() {
  const added: NewWorkItem[] = [];
  const repository: WorkItemRepository = {
    add: (item) => {
      added.push(item);
    },
    list: () => [],
    findById: () => undefined,
    update: () => {},
    markDeleted: () => false,
    restore: () => false,
    purgeDeletedBefore: () => 0,
    move: () => "moved",
  };
  let issued = 0;
  const addWorkItem = createAddWorkItem({
    repository,
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        issued += 1;
        return `id-${issued}`;
      },
    },
  });
  return { addWorkItem, added, issuedCount: () => issued };
}

describe("createAddWorkItem", () => {
  test("returns the id of the added item", () => {
    const { addWorkItem } = setUp();

    const result = addWorkItem(input());

    expect(result).toEqual({ ok: true, value: { id: "id-1" } });
  });

  test("stores the item with the id and the time from the ports", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input());

    expect(added).toEqual([
      {
        id: "id-1",
        title: "Add a work item",
        kind: "feature",
        description: "",
        status: "todo",
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]);
  });

  test("stores nothing when a rule is broken", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ title: "" }));

    expect(added).toEqual([]);
  });

  test("draws no id when the input is rejected", () => {
    const { addWorkItem, issuedCount } = setUp();

    addWorkItem(input({ title: "" }));

    expect(issuedCount()).toBe(0);
  });
});
