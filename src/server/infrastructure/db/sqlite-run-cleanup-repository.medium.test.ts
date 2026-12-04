import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type {
  RunCleanup,
  RunCleanupRepository,
} from "@/server/application/ports/run-cleanup-repository";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function cleanup(
  runId: string,
  dueAtMs: number,
  removeRunFolder = false,
): RunCleanup {
  return {
    runId,
    repository: "acme/web",
    branch: `feature/afk-${runId}`,
    removeRunFolder,
    dueAtMs,
  };
}

describe("createSqliteRunCleanupRepository", () => {
  test("lists the due cleanups oldest first", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("b", 20));
    repository.schedule(cleanup("a", 10));
    repository.schedule(cleanup("c", 40));

    expect(repository.listDue(30).map((due) => due.runId)).toEqual(["a", "b"]);
  });

  test("lists the cleanups due at the same time in run id order", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("b", 10));
    repository.schedule(cleanup("a", 10));

    expect(repository.listDue(10).map((due) => due.runId)).toEqual(["a", "b"]);
  });

  test("reads back a cleanup", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10, true));

    expect(repository.listDue(10)).toEqual([cleanup("a", 10, true)]);
  });

  test("merges a second schedule into the earlier time", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 100));

    repository.schedule(cleanup("a", 10));

    expect(repository.listDue(10)).toEqual([cleanup("a", 10)]);
  });

  test("keeps the earlier time of a later schedule", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10));

    repository.schedule(cleanup("a", 100));

    expect(repository.listDue(10)).toEqual([cleanup("a", 10)]);
  });

  test.each([
    ["once asked", true, false],
    ["when asked later", false, true],
  ])("removes the folder %s", (_case, first: boolean, second: boolean) => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10, first));

    repository.schedule(cleanup("a", 10, second));

    expect(repository.listDue(10)[0]?.removeRunFolder).toBe(true);
  });

  test("takes a cleanup out", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10, true));

    expect(repository.take("a")).toEqual(cleanup("a", 10, true));
  });

  test("takes nothing for an unknown run", () => {
    const repository = createSqliteRunCleanupRepository(db);

    expect(repository.take("a")).toBeUndefined();
  });

  test.each([
    ["taken", (repository: RunCleanupRepository) => repository.take("a")],
    ["removed", (repository: RunCleanupRepository) => repository.remove("a")],
  ])("leaves nothing to take once %s", (_case, act) => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10));
    act(repository);

    expect(repository.take("a")).toBeUndefined();
  });
});
