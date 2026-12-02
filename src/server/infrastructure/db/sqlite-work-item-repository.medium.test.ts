import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { NewWorkItem } from "@/server/domain/work-item";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function newItem(id: string): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "Line 1\nLine 2",
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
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

  test("lists each item without the description", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    repository.add(newItem("item-b"));

    const summaries = repository.list();

    expect(summaries).toEqual([
      {
        id: "item-a",
        title: "Title of item-a",
        kind: "feature",
        position: 0,
        status: "todo",
        createdAt: CREATED_AT,
      },
      {
        id: "item-b",
        title: "Title of item-b",
        kind: "feature",
        position: 1,
        status: "todo",
        createdAt: CREATED_AT,
      },
    ]);
  });

  test("stores the update time", () => {
    const repository = createSqliteWorkItemRepository(db);

    repository.add(newItem("item-a"));

    expect(repository.findById("item-a")?.updatedAt).toEqual(UPDATED_AT);
  });

  test("finds the whole item", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));

    const item = repository.findById("item-a");

    expect(item).toEqual({ ...newItem("item-a"), position: 0 });
  });

  test("finds nothing for an unknown id", () => {
    const repository = createSqliteWorkItemRepository(db);

    expect(repository.findById("item-x")).toBeUndefined();
  });

  test("changes the title, kind, description, and update time", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    const changedAt = new Date("2026-12-02T08:00:00.789Z");

    repository.update("item-a", {
      title: "New title",
      kind: "bug",
      description: "New body",
      updatedAt: changedAt,
    });

    const item = repository.findById("item-a");
    expect({
      title: item?.title,
      kind: item?.kind,
      description: item?.description,
      updatedAt: item?.updatedAt,
    }).toEqual({
      title: "New title",
      kind: "bug",
      description: "New body",
      updatedAt: changedAt,
    });
  });

  test("keeps the position, status, and creation time on update", () => {
    const repository = createSqliteWorkItemRepository(db);
    repository.add(newItem("item-a"));
    db.run(sql`UPDATE work_items SET position = 3`);

    repository.update("item-a", {
      title: "New title",
      kind: "bug",
      description: "New body",
      updatedAt: new Date("2026-12-02T08:00:00.789Z"),
    });

    const item = repository.findById("item-a");
    expect({
      position: item?.position,
      status: item?.status,
      createdAt: item?.createdAt,
    }).toEqual({ position: 3, status: "todo", createdAt: CREATED_AT });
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
