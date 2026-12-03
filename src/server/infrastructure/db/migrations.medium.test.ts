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
