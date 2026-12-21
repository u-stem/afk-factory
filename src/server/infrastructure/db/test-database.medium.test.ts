import { afterEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  type AppDatabase,
  CONNECTION_PRAGMAS,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  migratedTemplate,
  openTestDatabase,
} from "@/server/infrastructure/db/test-database.test-support";

const opened: AppDatabase[] = [];

function open(how: () => AppDatabase): AppDatabase {
  const db = how();
  opened.push(db);
  return db;
}

afterEach(() => {
  for (const db of opened.splice(0)) db.$client.close();
});

function schema(db: AppDatabase): unknown[] {
  return db.all(
    sql`SELECT type, name, sql FROM sqlite_master ORDER BY type, name`,
  );
}

function migrations(db: AppDatabase): unknown[] {
  return db.all(
    sql`SELECT hash, created_at FROM __drizzle_migrations ORDER BY id`,
  );
}

// メモリの DB の journal_mode は、WAL を当てても当てなくても memory を返す。
// そのため、journal_mode が写しに当たらなくなっても、比べただけでは見分けられない。
// 残りの3つは、当てる値が既定の値と違うので、当たっていないと食い違う。
function pragmas(db: AppDatabase): unknown[] {
  return ["busy_timeout", "journal_mode", "synchronous", "foreign_keys"].map(
    (name) => db.$client.query(`PRAGMA ${name}`).get(),
  );
}

describe("openTestDatabase", () => {
  test("has the same schema as openDatabase", () => {
    expect(schema(open(openTestDatabase))).toEqual(
      schema(open(() => openDatabase(":memory:"))),
    );
  });

  test("records the same applied migrations as openDatabase", () => {
    expect(migrations(open(openTestDatabase))).toEqual(
      migrations(open(() => openDatabase(":memory:"))),
    );
  });

  test("applies the same connection settings as openDatabase", () => {
    expect(pragmas(open(openTestDatabase))).toEqual(
      pragmas(open(() => openDatabase(":memory:"))),
    );
  });

  // journal_mode は、上の比べ方では見分けられない。openTestDatabase は並びをすべて当てるので、
  // 並びから抜けたことを、ここで見つける。写しに当てたことそのものは、確かめない。
  test("lists every connection setting, including journal_mode", () => {
    expect(Object.keys(CONNECTION_PRAGMAS)).toEqual([
      "busyTimeout",
      "journalMode",
      "synchronous",
      "foreignKeys",
    ]);
  });

  test("migrates the template only once per process", () => {
    expect(migratedTemplate()).toBe(migratedTemplate());
  });

  test("returns a copy that does not share rows with another copy", () => {
    const first = open(openTestDatabase);
    first.run(sql`CREATE TABLE scratch (id INTEGER)`);
    first.run(sql`INSERT INTO scratch VALUES (1)`);

    const second = open(openTestDatabase);

    expect(
      second.all(
        sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scratch'`,
      ),
    ).toEqual([]);
  });
});
