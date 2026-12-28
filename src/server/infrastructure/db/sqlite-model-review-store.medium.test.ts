import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteModelReviewStore } from "@/server/infrastructure/db/sqlite-model-review-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-22T00:00:00.000Z");
const MODEL = "claude-opus-5-6";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function newItem(id: string): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "chore",
    description: "",
    productId: null,
    repository: null,
    source: "improvement",
    status: "on_hold",
    causedBy: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

function add(id: string, model = MODEL) {
  return createSqliteModelReviewStore(db).add({ item: newItem(id), model });
}

describe("add", () => {
  test("records the name with the time of the item", () => {
    add("item-a");

    expect(
      db.values(sql`SELECT model, recorded_at FROM reviewed_models`),
    ).toEqual([[MODEL, AT.getTime()]]);
  });

  test("answers whether it added the item", () => {
    expect([add("item-a"), add("item-b")]).toEqual([true, false]);
  });

  test("adds no item for a name that is recorded", () => {
    add("item-a");
    add("item-b");

    expect(db.values(sql`SELECT id FROM work_items`)).toEqual([["item-a"]]);
  });

  test("leaves no name behind when the item cannot be written", () => {
    add("item-a");
    try {
      add("item-a", "claude-fable-5-2");
    } catch {
      // 同じ ID のタスクは書けない。ここでは、名前が残らないことだけを見る。
    }

    expect(createSqliteModelReviewStore(db).listReviewed()).toEqual([MODEL]);
  });
});

describe("listLaunchModels", () => {
  test("lists each set of models once in the order they first ran", () => {
    db.run(sql`PRAGMA foreign_keys = OFF`);
    db.run(
      sql`INSERT INTO run_launches (run_id, label, initialized_at, requested_model, model, used_models) VALUES
        ('run-1', 'implementing', 1, 'opus', 'claude-opus-5-6', '["claude-opus-5-6"]'),
        ('run-1', 'implementing', 2, NULL, 'claude-fable-5-2', NULL),
        ('run-2', 'implementing', 3, 'opus', 'claude-opus-5-6', '["claude-opus-5-6"]')`,
    );

    expect(createSqliteModelReviewStore(db).listLaunchModels()).toEqual([
      {
        requestedModel: "opus",
        model: "claude-opus-5-6",
        usedModels: ["claude-opus-5-6"],
      },
      { requestedModel: null, model: "claude-fable-5-2", usedModels: null },
    ]);
  });
});
