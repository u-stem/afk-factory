import { SQLiteError } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { NewWorkItem } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function newItem(
  id: string,
  criteria: readonly string[] = ["It is listed"],
): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "Line 1\nLine 2",
    status: "todo",
    createdAt: CREATED_AT,
    acceptanceCriteria: criteria.map((text, position) => ({
      id: `${id}-criterion-${position}`,
      text,
      position,
    })),
  };
}

function listIds(): string[] {
  return createSqliteWorkItemRepository(db)
    .list()
    .map((item) => item.id);
}

describe("createSqliteWorkItemRepository", () => {
  test("gives position 0 to the first item", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add(newItem("item-a"));

    expect(repository.findById("item-a")?.position).toBe(0);
  });

  test("puts a new item after the last one", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 7`);

    repository.add(newItem("item-b"));

    expect(repository.findById("item-b")?.position).toBe(8);
  });

  test("lists the items in position order", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));
    db.run(sql`UPDATE work_items SET position = 5 WHERE id = 'item-a'`);

    expect(listIds()).toEqual(["item-b", "item-a"]);
  });

  test("lists items with the same position in id order", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-b"));
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 0`);

    expect(listIds()).toEqual(["item-a", "item-b"]);
  });

  test("lists each item with its number of criteria", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a", ["A", "B"]));
    repository.add(newItem("item-b", []));

    const summaries = repository.list();

    expect(summaries).toEqual([
      {
        id: "item-a",
        title: "Title of item-a",
        kind: "feature",
        position: 0,
        status: "todo",
        createdAt: CREATED_AT,
        acceptanceCriterionCount: 2,
      },
      {
        id: "item-b",
        title: "Title of item-b",
        kind: "feature",
        position: 1,
        status: "todo",
        createdAt: CREATED_AT,
        acceptanceCriterionCount: 0,
      },
    ]);
  });

  test("finds the whole item with its criteria in order", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a", ["A", "B"]));

    const item = repository.findById("item-a");

    expect(item).toEqual({ ...newItem("item-a", ["A", "B"]), position: 0 });
  });

  test("finds nothing for an unknown id", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.findById("item-x")).toBeUndefined();
  });

  // 2つ目の条件の ID がぶつかって、追加が失敗する項目。
  function brokenItem(): NewWorkItem {
    const item = newItem("item-a", ["A", "B"]);
    return {
      ...item,
      acceptanceCriteria: item.acceptanceCriteria.map((criterion) => ({
        ...criterion,
        id: "duplicated",
      })),
    };
  }

  test("fails to add an item whose criterion cannot be stored", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(() => repository.add(brokenItem())).toThrow(
      "UNIQUE constraint failed: acceptance_criteria.id",
    );
  });

  test("leaves nothing behind when a criterion cannot be stored", () => {
    const repository = createSqliteWorkItemRepository(db);
    try {
      repository.add(brokenItem());
    } catch (error) {
      // 失敗の中身は、上のテストが確かめる。ここで確かめるのは、その後の状態である。
      // 想定外の種類の例外は、握りつぶさずに投げ直す。
      if (!(error instanceof SQLiteError)) throw error;
    }

    expect(repository.list()).toEqual([]);
  });

  test.each([
    ["list", () => createSqliteWorkItemRepository(db).list()],
    ["findById", () => createSqliteWorkItemRepository(db).findById("item-a")],
  ])("rejects a stored row with an unknown kind (%s)", (_case, read) => {
    createSqliteWorkItemRepository(db).add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET kind = 'epic'`);

    expect(read).toThrow("Invalid work item row item-a: kind invalid_value");
  });
});
