import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

const FILL_NUMBER_MIGRATION = "0010_fill_work_item_number.sql";

// drizzle が文を分けるときの区切り。
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

const numberRows = z.array(z.object({ id: z.string(), number: z.number() }));
const counterRows = z.array(z.object({ last_value: z.number() }));

let db: Database;

beforeEach(() => {
  db = new Database(":memory:");
});

afterEach(() => {
  db.close();
});

// マイグレーションの SQL を、drizzle と同じく区切りごとの文に分けて流す。
function runMigration(file: string): void {
  const text = readFileSync(join(MIGRATIONS_FOLDER, file), "utf8");
  for (const statement of text.split(STATEMENT_BREAKPOINT)) {
    db.run(statement);
  }
}

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_FOLDER)
    .filter((file) => file.endsWith(".sql"))
    .sort();
}

// 作業項目の番号を空にしたまま、この番号のマイグレーションの直前まで流す。
function migrateBefore(file: string): void {
  for (const name of migrationFiles()) {
    if (name === file) return;
    runMigration(name);
  }
}

function insertItem(id: string, createdAt: number): void {
  db.run(
    `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at)
     VALUES (?, 't', 'feature', '', 0, 'todo', ?, ?)`,
    [id, createdAt, createdAt],
  );
}

function numbersById(): Record<string, number> {
  const rows = numberRows.parse(
    db.query("SELECT id, number FROM work_items").all(),
  );
  return Object.fromEntries(rows.map((row) => [row.id, row.number]));
}

function counterValue(): number | undefined {
  const rows = counterRows.parse(
    db
      .query("SELECT last_value FROM counters WHERE name = 'work_item_number'")
      .all(),
  );
  return rows[0]?.last_value;
}

describe("0010_fill_work_item_number", () => {
  beforeEach(() => {
    migrateBefore(FILL_NUMBER_MIGRATION);
    insertItem("b", 1);
    insertItem("a", 1);
    insertItem("c", 0);
    runMigration(FILL_NUMBER_MIGRATION);
  });

  test("fills numbers in creation order, breaking ties by id", () => {
    expect(numbersById()).toEqual({ c: 1, a: 2, b: 3 });
  });

  test("sets the counter to the number of rows", () => {
    expect(counterValue()).toBe(3);
  });
});

describe("0010_fill_work_item_number on an empty table", () => {
  test("sets the counter to 0", () => {
    migrateBefore(FILL_NUMBER_MIGRATION);

    runMigration(FILL_NUMBER_MIGRATION);

    expect(counterValue()).toBe(0);
  });
});

const FILL_FINISHED_AT_MIGRATION = "0016_fill_work_item_finished_at.sql";

const finishedAtRows = z.array(
  z.object({ id: z.string(), finished_at: z.number().nullable() }),
);

describe("0016_fill_work_item_finished_at", () => {
  // 状態と更新日時を決めた項目を足す。番号は足した順に振る。
  function insertWithStatus(id: string, status: string, updatedAt: number) {
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES (?, 't', 'feature', '', 0, ?, 0, ?, (SELECT COUNT(*) + 1 FROM work_items))`,
      [id, status, updatedAt],
    );
  }

  function insertRun(
    id: string,
    workItemId: string,
    attempt: number,
    finishedAt: number | null,
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, finished_at, active_ms, cost_usd)
       VALUES (?, ?, ?, 'acme/web', 'b', 'publishing', 0, 'succeeded', 0, ?, 0, 0)`,
      [id, workItemId, attempt, finishedAt],
    );
  }

  function finishedAtById(): Record<string, number | null> {
    const rows = finishedAtRows.parse(
      db.query("SELECT id, finished_at FROM work_items").all(),
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.finished_at]));
  }

  beforeEach(() => {
    migrateBefore(FILL_FINISHED_AT_MIGRATION);
    insertWithStatus("done", "done", 1);
    insertRun("done-1", "done", 1, 10);
    insertRun("done-2", "done", 2, 20);
    insertWithStatus("canceled", "canceled", 1);
    insertRun("canceled-1", "canceled", 1, 30);
    insertWithStatus("no-run", "done", 40);
    insertWithStatus("unfinished-run", "canceled", 50);
    insertRun("unfinished-run-1", "unfinished-run", 1, null);
    insertWithStatus("todo", "todo", 1);
    insertRun("todo-1", "todo", 1, 60);
    insertWithStatus("doubled", "done", 1);
    insertRun("doubled-a", "doubled", 1, 70);
    insertRun("doubled-b", "doubled", 1, 80);
    runMigration(FILL_FINISHED_AT_MIGRATION);
  });

  test.each([
    ["the latest attempt of a done item", "done", 20],
    ["a canceled item", "canceled", 30],
    ["the larger run id for the same attempt", "doubled", 80],
  ])("takes the finish time of the latest run (%s)", (_case, id, expected) => {
    expect(finishedAtById()[id]).toBe(expected);
  });

  test.each([
    ["no run", "no-run", 40],
    ["a run without a finish time", "unfinished-run", 50],
  ])(
    "falls back to the update time of a finished item (%s)",
    (_case, id, expected) => {
      expect(finishedAtById()[id]).toBe(expected);
    },
  );

  test("leaves an unfinished item unfinished", () => {
    expect(finishedAtById()["todo"]).toBeNull();
  });
});
