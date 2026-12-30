import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunSandboxRecords } from "@/server/infrastructure/db/sqlite-run-sandbox-records";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteRunSandboxRecords", () => {
  test("lists the sandboxes, the oldest first", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-2", { at: new Date(2000), sharedBy: 1 });
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });

    expect(records.list()).toEqual(["run-1", "run-2"]);
  });

  test("lists what was made at the same time in run id order", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-2", { at: new Date(1000), sharedBy: 1 });
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });

    expect(records.list()).toEqual(["run-1", "run-2"]);
  });

  test("takes the new time when a sandbox is made anew", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });
    records.add("run-2", { at: new Date(2000), sharedBy: 1 });

    records.add("run-1", { at: new Date(3000), sharedBy: 1 });

    expect(records.list()).toEqual(["run-2", "run-1"]);
  });

  test("knows only the sandboxes whose preparation ended", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });
    records.add("run-2", { at: new Date(2000), sharedBy: 1 });

    records.markPrepared("run-1");

    expect(
      ["run-1", "run-2", "run-3"].map((id) => records.isPrepared(id)),
    ).toEqual([true, false, false]);
  });

  test("forgets the preparation of a sandbox that is made anew", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });
    records.markPrepared("run-1");

    records.add("run-1", { at: new Date(2000), sharedBy: 1 });

    expect(records.isPrepared("run-1")).toBe(false);
  });

  test("knows the size of a sandbox, and the new one when it is made anew", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });
    records.add("run-2", { at: new Date(1000), sharedBy: 1 });
    records.add("run-2", { at: new Date(2000), sharedBy: 2 });

    expect(
      ["run-1", "run-2", "run-3"].map((id) => records.sharedByOf(id)),
    ).toEqual([1, 2, null]);
  });

  test("forgets a removed sandbox only", () => {
    const records = createSqliteRunSandboxRecords(db, systemClock);
    records.add("run-1", { at: new Date(1000), sharedBy: 1 });
    records.add("run-2", { at: new Date(2000), sharedBy: 1 });

    records.remove("run-1");

    expect(records.list()).toEqual(["run-2"]);
  });
});
