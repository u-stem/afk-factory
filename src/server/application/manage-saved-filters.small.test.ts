import { describe, expect, test } from "bun:test";

import { createSavedFilters } from "@/server/application/manage-saved-filters";
import type { SavedFilterStore } from "@/server/application/ports/saved-filter-store";
import { FILTER_NAME_TAKEN } from "@/server/domain/saved-filter";

const NOW = new Date("2026-12-20T09:00:00.000Z");
const FILTER = [{ field: "failed", is: true }] as const;

const REQUIRED = {
  ok: false,
  reason: "invalid",
  errors: [{ field: "name", code: "required" }],
} as const;

const CONFLICT = {
  ok: false,
  reason: "conflict",
  errors: [FILTER_NAME_TAKEN],
} as const;

function setUp(answers: Partial<SavedFilterStore> = {}) {
  const calls: unknown[] = [];
  const filters = createSavedFilters({
    store: {
      list: () => [{ id: "a", name: "A", filter: FILTER }],
      add: (filter) => {
        calls.push(filter);
        return "added";
      },
      update: (id, changes) => {
        calls.push([id, changes]);
        return "updated";
      },
      remove: (id) => id === "a",
      ...answers,
    },
    clock: { now: () => NOW },
    idGenerator: { generate: () => "new" },
  });
  return { filters, calls };
}

test("lists and removes what the store holds", () => {
  const { filters } = setUp();

  expect([filters.list(), filters.remove("a"), filters.remove("gone")]).toEqual(
    [[{ id: "a", name: "A", filter: FILTER }], true, false],
  );
});

describe("add", () => {
  test("saves the conditions under the trimmed name", () => {
    const { filters, calls } = setUp();

    const result = filters.add({ name: " 失敗 ", filter: FILTER });

    expect([result, calls]).toEqual([
      { ok: true, id: "new" },
      [{ id: "new", name: "失敗", filter: FILTER, createdAt: NOW }],
    ]);
  });

  test("refuses a blank name", () => {
    expect(setUp().filters.add({ name: " ", filter: FILTER })).toEqual(
      REQUIRED,
    );
  });

  test("refuses the name of another filter", () => {
    const { filters } = setUp({ add: () => "name_taken" });

    expect(filters.add({ name: "失敗", filter: FILTER })).toEqual(CONFLICT);
  });
});

describe("update", () => {
  test("changes only the conditions when no name was sent", () => {
    const { filters, calls } = setUp();

    const result = filters.update("a", { filter: FILTER });

    expect([result, calls]).toEqual([
      { ok: true },
      [["a", { name: undefined, filter: FILTER }]],
    ]);
  });

  test("changes the name, trimmed", () => {
    const { filters, calls } = setUp();

    filters.update("a", { name: " 失敗 " });

    expect(calls).toEqual([["a", { name: "失敗", filter: undefined }]]);
  });

  test("refuses a blank name", () => {
    expect(setUp().filters.update("a", { name: "" })).toEqual(REQUIRED);
  });

  test("refuses the name of another filter", () => {
    const { filters } = setUp({ update: () => "name_taken" });

    expect(filters.update("a", { name: "失敗" })).toEqual(CONFLICT);
  });

  test("tells that the filter is gone", () => {
    const { filters } = setUp({ update: () => "not_found" });

    expect(filters.update("gone", { name: "失敗" })).toEqual({
      ok: false,
      reason: "not_found",
      errors: [],
    });
  });
});
