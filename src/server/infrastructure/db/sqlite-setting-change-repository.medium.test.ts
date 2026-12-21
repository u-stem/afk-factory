import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { SettingChangeQuery } from "@/server/application/ports/setting-change-repository";
import {
  isReadableSettingChange,
  type SettingChangeEntry,
  type UnreadableSettingChange,
} from "@/server/domain/setting-change";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { settingChanges } from "@/server/infrastructure/db/schema";
import {
  createSqliteSettingChangeRepository,
  type NewSettingChange,
  recordSettingChange,
} from "@/server/infrastructure/db/sqlite-setting-change-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

const NO_BOUNDS = { since: null, until: null, limit: 100 };

function change(overrides: Partial<NewSettingChange> = {}): NewSettingChange {
  return {
    scope: "factory",
    targetId: null,
    targetLabel: null,
    key: "autoRun",
    before: false,
    after: true,
    changedAt: new Date("2026-12-10T01:00:00.000Z"),
    entry: "api",
    ...overrides,
  };
}

// 読めた行だけを返す。
function readable(query: SettingChangeQuery) {
  return createSqliteSettingChangeRepository(db)
    .list(query)
    .filter(isReadableSettingChange);
}

// 検査のない列に、読み戻しが弾くべき値を、直に書く。
function insertRaw(values: Partial<typeof settingChanges.$inferInsert>): void {
  db.insert(settingChanges)
    .values({
      scope: "factory",
      key: "autoRun",
      changedAt: new Date("2026-12-10T01:00:00.000Z"),
      actor: "human",
      entry: "api",
      ...values,
    })
    .run();
}

describe("recordSettingChange and list", () => {
  test("returns the id of the row it added", () => {
    recordSettingChange(db, change());

    expect(recordSettingChange(db, change({ key: "keepAwake" }))).toBe(2);
  });

  test("reads a change back as it was written", () => {
    recordSettingChange(db, change());

    expect(createSqliteSettingChangeRepository(db).list(NO_BOUNDS)).toEqual([
      { id: 1, ...change(), actor: "human" },
    ]);
  });

  test.each<[string, NewSettingChange["before"]]>([
    ["a boolean", true],
    ["a number", 12.5],
    ["a string", "others"],
    ["a pair of strings", { fullName: "acme/web", githubId: "R_1" }],
    ["nothing", null],
  ])("keeps %s as the value", (_case, value) => {
    recordSettingChange(db, change({ before: value }));

    expect(readable(NO_BOUNDS)[0]?.before).toEqual(value);
  });

  test.each<[SettingChangeEntry, "human" | "factory"]>([
    ["api", "human"],
    ["mcp", "human"],
    ["factory", "factory"],
  ])("writes who changed from the entry (%s)", (entry, actor) => {
    recordSettingChange(db, change({ entry }));

    expect(readable(NO_BOUNDS)[0]?.actor).toBe(actor);
  });

  test("lists the newest first, and the later row first at the same time", () => {
    recordSettingChange(db, change({ key: "first" }));
    recordSettingChange(db, change({ key: "second" }));
    recordSettingChange(
      db,
      change({ key: "third", changedAt: new Date("2026-12-11T01:00:00.000Z") }),
    );

    expect(readable(NO_BOUNDS).map((row) => row.key)).toEqual([
      "third",
      "second",
      "first",
    ]);
  });

  test("includes the start of the period and excludes the end", () => {
    const at = (iso: string) => ({ changedAt: new Date(iso) });
    recordSettingChange(
      db,
      change({ key: "before", ...at("2026-12-09T23:59:59.999Z") }),
    );
    recordSettingChange(
      db,
      change({ key: "start", ...at("2026-12-10T00:00:00.000Z") }),
    );
    recordSettingChange(
      db,
      change({ key: "end", ...at("2026-12-11T00:00:00.000Z") }),
    );

    expect(
      readable({
        since: new Date("2026-12-10T00:00:00.000Z"),
        until: new Date("2026-12-11T00:00:00.000Z"),
        limit: 100,
      }).map((row) => row.key),
    ).toEqual(["start"]);
  });

  test("stops at the limit", () => {
    for (const key of ["a", "b", "c"]) recordSettingChange(db, change({ key }));

    expect(
      createSqliteSettingChangeRepository(db).list({ ...NO_BOUNDS, limit: 2 })
        .length,
    ).toBe(2);
  });

  test("returns nothing when nothing was written", () => {
    expect(createSqliteSettingChangeRepository(db).list(NO_BOUNDS)).toEqual([]);
  });
});

describe("list on a row that was written wrongly", () => {
  test.each<
    [
      string,
      Partial<typeof settingChanges.$inferInsert>,
      UnreadableSettingChange["unreadable"],
    ]
  >([
    ["a scope that is not known", { scope: "run" }, "scope"],
    ["an entry that is not known", { entry: "cli" }, "entry"],
    ["an actor that does not match the entry", { actor: "factory" }, "actor"],
    ["a value that is not JSON", { before: "{" }, "before"],
    ["a value of a wrong shape", { after: "[1]" }, "after"],
  ])("returns the row ID and the column for %s", (_case, values, field) => {
    insertRaw(values);

    expect(createSqliteSettingChangeRepository(db).list(NO_BOUNDS)).toEqual([
      { id: 1, unreadable: field },
    ]);
  });

  test("still reads the other rows", () => {
    insertRaw({ scope: "run" });
    recordSettingChange(db, change());

    expect(
      createSqliteSettingChangeRepository(db)
        .list(NO_BOUNDS)
        .map((row) => row.id),
    ).toEqual([2, 1]);
  });
});
