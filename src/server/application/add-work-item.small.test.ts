import { describe, expect, test } from "bun:test";
import { createAddWorkItem } from "@/server/application/add-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { FieldError } from "@/server/domain/validation";
import type { NewWorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-01T09:00:00.000Z");

type Input = Parameters<ReturnType<typeof createAddWorkItem>>[0];

function input(overrides: Partial<Input> = {}): Input {
  return {
    title: "Add a work item",
    kind: "feature",
    description: "",
    acceptanceCriteria: ["It is listed"],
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

  test("stores the item with ids and the time from the ports", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ acceptanceCriteria: ["A", "B"] }));

    expect(added).toEqual([
      {
        id: "id-1",
        title: "Add a work item",
        kind: "feature",
        description: "",
        status: "todo",
        createdAt: NOW,
        acceptanceCriteria: [
          { id: "id-2", text: "A", position: 0 },
          { id: "id-3", text: "B", position: 1 },
        ],
      },
    ]);
  });

  test.each([
    ["one criterion", 1],
    ["twenty criteria", 20],
  ])("accepts a count within the limits (%s)", (_case, count) => {
    const { addWorkItem } = setUp();

    const result = addWorkItem(
      input({ acceptanceCriteria: Array.from({ length: count }, () => "A") }),
    );

    expect(result.ok).toBe(true);
  });

  test.each<[string, number, FieldError]>([
    [
      "no criteria",
      0,
      { field: "acceptanceCriteria", code: "too_few", min: 1 },
    ],
    [
      "twenty-one criteria",
      21,
      { field: "acceptanceCriteria", code: "too_many", max: 20 },
    ],
  ])("rejects a count outside the limits (%s)", (_case, count, error) => {
    const { addWorkItem } = setUp();

    const result = addWorkItem(
      input({ acceptanceCriteria: Array.from({ length: count }, () => "A") }),
    );

    expect(result).toEqual({ ok: false, errors: [error] });
  });

  test("reports the rules of the item and the count together", () => {
    const { addWorkItem } = setUp();

    const result = addWorkItem(input({ title: "", acceptanceCriteria: [] }));

    expect(result).toEqual({
      ok: false,
      errors: [
        { field: "title", code: "required" },
        { field: "acceptanceCriteria", code: "too_few", min: 1 },
      ],
    });
  });

  test.each([
    ["no criteria", 0],
    ["twenty-one criteria", 21],
  ])("stores nothing when only the count is wrong (%s)", (_case, count) => {
    const { addWorkItem, added } = setUp();

    addWorkItem(
      input({ acceptanceCriteria: Array.from({ length: count }, () => "A") }),
    );

    expect(added).toEqual([]);
  });

  test("stores nothing when a rule is broken", () => {
    const { addWorkItem, added } = setUp();

    addWorkItem(input({ title: "" }));

    expect(added).toEqual([]);
  });

  test.each<[string, Partial<Input>]>([
    ["a broken rule", { title: "" }],
    ["a wrong count", { acceptanceCriteria: [] }],
    ["both", { title: "", acceptanceCriteria: [] }],
  ])("draws no id when the input is rejected (%s)", (_case, overrides) => {
    const { addWorkItem, issuedCount } = setUp();

    addWorkItem(input(overrides));

    expect(issuedCount()).toBe(0);
  });
});
