import { beforeEach, describe, expect, test } from "bun:test";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteUpdateStarts } from "@/server/infrastructure/db/sqlite-update-starts";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

describe("createSqliteUpdateStarts", () => {
  test("has no tag before an update was started", () => {
    const starts = createSqliteUpdateStarts(db);

    expect(starts.lastTag()).toBeNull();
  });

  test("returns the tag that was remembered", () => {
    const starts = createSqliteUpdateStarts(db);

    starts.remember("v0.22.0");

    expect(starts.lastTag()).toBe("v0.22.0");
  });

  test("keeps only the last tag", () => {
    const starts = createSqliteUpdateStarts(db);
    starts.remember("v0.22.0");

    starts.remember("v0.23.0");

    expect(starts.lastTag()).toBe("v0.23.0");
  });

  test("keeps the tag for a store that opens the same database again", () => {
    createSqliteUpdateStarts(db).remember("v0.22.0");

    expect(createSqliteUpdateStarts(db).lastTag()).toBe("v0.22.0");
  });
});
