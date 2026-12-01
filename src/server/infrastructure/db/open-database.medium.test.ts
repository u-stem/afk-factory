import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { openDatabase } from "@/server/infrastructure/db/open-database";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

const journalSchema = z.looseObject({
  entries: z.array(z.looseObject({ when: z.number() })),
});

let dir: string;
let closeAll: (() => void)[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-factory-open-database-"));
  closeAll = [];
});

afterEach(() => {
  for (const close of closeAll) close();
  rmSync(dir, { recursive: true, force: true });
});

function open(path: string, migrationsFolder?: string) {
  const db =
    migrationsFolder === undefined
      ? openDatabase(path)
      : openDatabase(path, { migrationsFolder });
  closeAll.push(() => db.$client.close());
  return db;
}

// 本物のマイグレーションを一時フォルダに写し、journal の when を返す。
function copyMigrations(): { folder: string; whens: number[] } {
  const folder = join(dir, "migrations");
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = journalSchema.parse(
    JSON.parse(readFileSync(join(folder, "meta", "_journal.json"), "utf8")),
  );
  return { folder, whens: journal.entries.map((entry) => entry.when) };
}

// drizzle-kit が作るのと同じ形で、マイグレーションを1つ足す。
function addMigration(
  folder: string,
  migration: { tag: string; when: number; statement: string },
): void {
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = journalSchema.parse(
    JSON.parse(readFileSync(journalPath, "utf8")),
  );
  const entry = {
    idx: journal.entries.length,
    version: "6",
    when: migration.when,
    tag: migration.tag,
    breakpoints: true,
  };
  writeFileSync(
    journalPath,
    JSON.stringify({ ...journal, entries: [...journal.entries, entry] }),
  );
  writeFileSync(join(folder, `${migration.tag}.sql`), migration.statement);
}

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

describe("openDatabase", () => {
  test("creates the folder readable only by the owner", () => {
    const path = join(dir, "nested", "data", "app.db");

    open(path);

    expect(modeOf(dirname(path))).toBe(0o700);
  });

  test("makes the file readable only by the owner", () => {
    const path = join(dir, "app.db");

    open(path);

    expect(modeOf(path)).toBe(0o600);
  });

  test.each<[string, SQL, string | number]>([
    ["journal_mode", sql`PRAGMA journal_mode`, "wal"],
    ["busy_timeout", sql`PRAGMA busy_timeout`, 5000],
    ["synchronous", sql`PRAGMA synchronous`, 1],
    ["foreign_keys", sql`PRAGMA foreign_keys`, 1],
  ])("sets the pragma (%s)", (_case, query, value) => {
    const db = open(join(dir, "app.db"));

    expect(db.values(query)).toEqual([[value]]);
  });

  test("applies the migrations to an in-memory database", () => {
    const db = open(":memory:");

    const tables = db.values(
      sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    );

    expect(tables).toEqual([
      ["__drizzle_migrations"],
      ["acceptance_criteria"],
      ["work_items"],
    ]);
  });

  test("backs up an existing file before applying a new migration", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_next",
      when: Math.max(...whens) + 1,
      statement:
        "CREATE INDEX `work_items_title_idx` ON `work_items` (`title`);",
    });

    open(path, folder);

    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });

  test("backs up an existing file that has never been migrated", () => {
    const path = join(dir, "app.db");
    new Database(path).close();

    open(path);

    expect(readdirSync(join(dir, "backups"))).toHaveLength(1);
  });

  test("does not back up a new file", () => {
    open(join(dir, "app.db"));

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test("does not back up when every migration is applied", () => {
    const path = join(dir, "app.db");
    open(path).$client.close();

    open(path);

    expect(existsSync(join(dir, "backups"))).toBe(false);
  });

  test("fails when a migration older than the applied ones arrives later", () => {
    const path = join(dir, "app.db");
    const { folder, whens } = copyMigrations();
    open(path, folder).$client.close();
    addMigration(folder, {
      tag: "0001_older",
      when: Math.min(...whens) - 1,
      statement:
        "CREATE INDEX `work_items_title_idx` ON `work_items` (`title`);",
    });

    expect(() => open(path, folder)).toThrow("do not match the journal");
  });

  test("fails when a migration leaves a broken foreign key", () => {
    const { folder, whens } = copyMigrations();
    addMigration(folder, {
      tag: "0001_orphan",
      when: Math.max(...whens) + 1,
      statement:
        "INSERT INTO `acceptance_criteria` VALUES ('c', 'missing', 'x', 0);",
    });

    expect(() => open(join(dir, "app.db"), folder)).toThrow(
      "Foreign key check failed",
    );
  });
});
