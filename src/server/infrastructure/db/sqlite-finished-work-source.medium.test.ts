import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFinishedWorkSource } from "@/server/infrastructure/db/sqlite-finished-work-source";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  for (const id of ["shop", "blog"]) {
    createSqliteProductRepository(db, { clock: systemClock, entry: "api" }).add(
      { id, name: id, createdAt: CREATED_AT, updatedAt: CREATED_AT },
    );
  }
});

afterEach(() => {
  db.$client.close();
});

function at(hour: number): Date {
  return new Date(Date.UTC(2026, 11, 20, hour));
}

// タスクを足す。`hour` を渡すと、その時刻に終わったことにする。
function add(
  id: string,
  options: {
    readonly hour?: number;
    readonly status?: "canceled" | "awaiting_children";
    readonly productId?: string | null;
    readonly kind?: NewWorkItem["kind"];
    readonly source?: NewWorkItem["source"];
  } = {},
) {
  createSqliteWorkItemRepository(db).add({
    id,
    title: `Title of ${id}`,
    kind: options.kind ?? "feature",
    description: "",
    productId: options.productId === undefined ? "shop" : options.productId,
    repository: null,
    source: options.source ?? "ui",
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  const { hour } = options;
  const status = options.status ?? (hour === undefined ? "todo" : "done");
  db.run(
    sql`UPDATE work_items SET status = ${status}, finished_at = ${hour === undefined ? null : at(hour).getTime()} WHERE id = ${id}`,
  );
}

// 足してあるタスクを、親とサブタスクに分けたことにする。
function split(parentId: string, childIds: readonly string[]) {
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: `run-${parentId}`,
    workItemId: parentId,
    attempt: 1,
    repository: "acme/shop",
    branch: `feature/${parentId}`,
    startedAt: CREATED_AT,
  });
  db.run(
    sql`INSERT INTO work_item_splits (parent_id, run_id, approved_digest, created_at) VALUES (${parentId}, ${`run-${parentId}`}, 'digest', ${CREATED_AT.getTime()})`,
  );
  for (const [index, childId] of childIds.entries()) {
    db.run(
      sql`INSERT INTO work_item_split_children (child_id, parent_id, "order", depends_on, criteria) VALUES (${childId}, ${parentId}, ${index + 1}, '[]', '[1]')`,
    );
  }
}

function works(
  query: Partial<
    Parameters<
      ReturnType<typeof createSqliteFinishedWorkSource>["listFinishedWorkIds"]
    >[0]
  > = {},
) {
  return createSqliteFinishedWorkSource(db).listFinishedWorkIds({
    limit: 50,
    productId: undefined,
    filter: [],
    now: at(0),
    ...query,
  });
}

describe("listFinishedWorkIds", () => {
  test("lists the finished work from the newest, without what is still open", () => {
    add("first", { hour: 1 });
    add("open");
    add("second", { hour: 2, status: "canceled" });

    expect(works()).toEqual(["second", "first"]);
  });

  test("puts the higher number first at the same time", () => {
    add("first", { hour: 1 });
    add("second", { hour: 1 });

    expect(works()).toEqual(["second", "first"]);
  });

  test("makes the sub-items one work with their parent", () => {
    add("parent", { hour: 3 });
    add("child-1", { hour: 1 });
    add("child-2", { hour: 3 });
    add("between", { hour: 2 });
    split("parent", ["child-1", "child-2"]);

    expect(works()).toEqual(["parent", "between"]);
  });

  test("makes one work of a canceled parent and its sub-items", () => {
    add("parent", { hour: 2, status: "canceled" });
    add("child-1", { hour: 1 });
    split("parent", ["child-1"]);

    expect(works()).toEqual(["parent"]);
  });

  test("makes one work when neither the parent nor the sub-item has a product", () => {
    add("parent", { hour: 2, productId: null });
    add("child-1", { hour: 1, productId: null });
    split("parent", ["child-1"]);

    expect(works()).toEqual(["parent"]);
  });

  test("lists the parent that is still open at the last finish of its sub-items", () => {
    add("parent", { status: "awaiting_children" });
    add("child-1", { hour: 1 });
    add("between", { hour: 2 });
    add("child-2", { hour: 3 });
    add("child-3");
    split("parent", ["child-1", "child-2", "child-3"]);

    expect(works()).toEqual(["parent", "between"]);
  });

  test("does not list a parent before any of its sub-items finished", () => {
    add("parent", { status: "awaiting_children" });
    add("child-1");
    split("parent", ["child-1"]);

    expect(works()).toEqual([]);
  });

  test("gives a sub-item its own row when the parent is in the trash", () => {
    add("parent", { hour: 2 });
    add("child-1", { hour: 1 });
    split("parent", ["child-1"]);
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'parent'`);

    expect(works()).toEqual(["child-1"]);
  });

  test("gives a sub-item its own row when it moved to another product", () => {
    add("parent", { hour: 2 });
    add("child-1", { hour: 1, productId: "blog" });
    split("parent", ["child-1"]);

    expect([works(), works({ productId: "blog" })]).toEqual([
      ["parent", "child-1"],
      ["child-1"],
    ]);
  });

  test("leaves out what is in the trash", () => {
    add("gone", { hour: 1 });
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'gone'`);

    expect(works()).toEqual([]);
  });

  test("keeps only the work of the product", () => {
    add("here", { hour: 1 });
    add("there", { hour: 2, productId: "blog" });

    expect(works({ productId: "shop" })).toEqual(["here"]);
  });

  test("counts the limit after what the filter leaves out", () => {
    add("asked", { hour: 1 });
    add("review", { hour: 2, kind: "review" });
    add("audit", { hour: 3, source: "audit" });

    expect(
      works({ filter: [{ field: "routine", is: false }], limit: 1 }),
    ).toEqual(["asked"]);
  });

  test("lists a work when one of its sub-items matches the filter", () => {
    add("parent", { hour: 3 });
    add("child-1", { hour: 1, kind: "bug" });
    add("other", { hour: 2 });
    split("parent", ["child-1"]);

    expect(works({ filter: [{ field: "kind", values: ["bug"] }] })).toEqual([
      "parent",
    ]);
  });

  test("counts the limit in works, not in items", () => {
    add("parent", { hour: 5 });
    add("child-1", { hour: 3 });
    add("child-2", { hour: 4 });
    add("older", { hour: 1 });
    split("parent", ["child-1", "child-2"]);

    expect(works({ limit: 2 })).toEqual(["parent", "older"]);
  });
});
