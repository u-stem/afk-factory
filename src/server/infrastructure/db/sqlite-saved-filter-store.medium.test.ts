import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { WorkFilter } from "@/server/domain/work-filter";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteSavedFilterStore } from "@/server/infrastructure/db/sqlite-saved-filter-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const FAILED: WorkFilter = [{ field: "failed", is: true }];
const BUGS: WorkFilter = [{ field: "kind", values: ["bug"] }];

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 読む関数は、決まった2つの条件だけを読めることにする。
function openStore() {
  return createSqliteSavedFilterStore(db, (value) =>
    [FAILED, BUGS].find((filter) => Bun.deepEquals(filter, value)),
  );
}

function add(id: string, name: string, minute = 0) {
  return openStore().add({
    id,
    name,
    filter: FAILED,
    createdAt: new Date(Date.UTC(2026, 11, 20, 9, minute)),
  });
}

test("lists the filters in the order they were saved", () => {
  add("later", "B", 2);
  add("first", "C", 1);

  expect(openStore().list()).toEqual([
    { id: "first", name: "C", filter: FAILED },
    { id: "later", name: "B", filter: FAILED },
  ]);
});

test("leaves out a filter that it cannot read, and logs it", () => {
  add("old", "Old");
  add("good", "Good");
  db.run(sql`UPDATE saved_filters SET filter = '[{}]' WHERE id = 'old'`);
  const log = spyOn(console, "error").mockImplementation(() => {});

  const ids = openStore()
    .list()
    .map(({ id }) => id);
  const logged = log.mock.calls;
  log.mockRestore();

  expect([ids, logged]).toEqual([["good"], [["Unreadable saved filter old"]]]);
});

test("does not add a second filter of the same name", () => {
  const results = [add("a", "Same"), add("b", "Same")];

  expect([results, openStore().list().length]).toEqual([
    ["added", "name_taken"],
    1,
  ]);
});

describe("update", () => {
  test("keeps the name when only the conditions change", () => {
    add("a", "A");

    const result = openStore().update("a", { filter: BUGS });

    expect([result, openStore().list()]).toEqual([
      "updated",
      [{ id: "a", name: "A", filter: BUGS }],
    ]);
  });

  test("keeps the conditions when only the name changes", () => {
    add("a", "A");

    const result = openStore().update("a", { name: "B" });

    expect([result, openStore().list()]).toEqual([
      "updated",
      [{ id: "a", name: "B", filter: FAILED }],
    ]);
  });

  test("takes the name that the filter already has", () => {
    add("a", "A");

    expect(openStore().update("a", { name: "A", filter: BUGS })).toBe(
      "updated",
    );
  });

  test("does not take the name of another filter", () => {
    add("a", "A");
    add("b", "B");

    expect(openStore().update("b", { name: "A" })).toBe("name_taken");
  });

  test("tells that the filter is gone", () => {
    expect(openStore().update("gone", { name: "A" })).toBe("not_found");
  });
});

test("removes a filter once", () => {
  add("a", "A");

  expect([openStore().remove("a"), openStore().remove("a")]).toEqual([
    true,
    false,
  ]);
});
