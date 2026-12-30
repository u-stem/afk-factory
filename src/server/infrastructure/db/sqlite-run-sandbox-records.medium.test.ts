import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunSandboxRecords } from "@/server/infrastructure/db/sqlite-run-sandbox-records";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteRunSandboxRecords", () => {
  test("lists the sandboxes, the oldest first", () => {
    const records = createSqliteRunSandboxRecords(db);
    records.add("run-2", new Date(2000));
    records.add("run-1", new Date(1000));

    expect(records.list()).toEqual(["run-1", "run-2"]);
  });

  test("lists what was made at the same time in run id order", () => {
    const records = createSqliteRunSandboxRecords(db);
    records.add("run-2", new Date(1000));
    records.add("run-1", new Date(1000));

    expect(records.list()).toEqual(["run-1", "run-2"]);
  });

  // 続きの実行が、同じ VM を開き直すため。
  test("keeps the first time when a sandbox is added again", () => {
    const records = createSqliteRunSandboxRecords(db);
    records.add("run-1", new Date(1000));
    records.add("run-2", new Date(2000));

    records.add("run-1", new Date(3000));

    expect(records.list()).toEqual(["run-1", "run-2"]);
  });

  test("forgets a removed sandbox only", () => {
    const records = createSqliteRunSandboxRecords(db);
    records.add("run-1", new Date(1000));
    records.add("run-2", new Date(2000));

    records.remove("run-1");

    expect(records.list()).toEqual(["run-2"]);
  });
});
