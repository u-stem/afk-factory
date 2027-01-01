import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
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

    expect(repository.listDue(30, 0).map((due) => due.runId)).toEqual([
      "a",
      "b",
    ]);
  });

  test("lists the cleanups due at the same time in run id order", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("b", 10));
    repository.schedule(cleanup("a", 10));

    expect(repository.listDue(10, 0).map((due) => due.runId)).toEqual([
      "a",
      "b",
    ]);
  });

  test("reads back a cleanup", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10, true));

    expect(repository.listDue(10, 0)).toEqual([cleanup("a", 10, true)]);
  });

  test("merges a second schedule into the earlier time", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 100));

    repository.schedule(cleanup("a", 10));

    expect(repository.listDue(10, 0)).toEqual([cleanup("a", 10)]);
  });

  test("keeps the earlier time of a later schedule", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10));

    repository.schedule(cleanup("a", 100));

    expect(repository.listDue(10, 0)).toEqual([cleanup("a", 10)]);
  });

  test.each([
    ["once asked", true, false],
    ["when asked later", false, true],
  ])("removes the folder %s", (_case, first: boolean, second: boolean) => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10, first));

    repository.schedule(cleanup("a", 10, second));

    expect(repository.listDue(10, 0)[0]?.removeRunFolder).toBe(true);
  });

  function canceled(runId: string, canceledAtMs: number): RunCleanup {
    return { ...cleanup(runId, canceledAtMs), afterCancel: true };
  }

  test("keeps the work of a canceled run until the given time", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(canceled("old", 10));
    repository.schedule(canceled("new", 20));

    expect(repository.listDue(100, 10)).toEqual([canceled("old", 10)]);
  });

  test("lists the times of the cancels, oldest first, without the other cleanups", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(canceled("new", 20));
    repository.schedule(cleanup("other", 15));
    repository.schedule(canceled("old", 10));

    expect(repository.listCanceledAt()).toEqual([new Date(10), new Date(20)]);
  });

  test("takes out the cleanup of a canceled run as it was", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(canceled("a", 10));

    expect(repository.take("a")).toEqual(canceled("a", 10));
  });

  test.each([
    ["before", cleanup("a", 20), canceled("a", 10)],
    ["after", canceled("a", 10), cleanup("a", 20)],
  ])(
    "does not keep the work when a cleanup without a cancel comes %s",
    (_case, first, second) => {
      const repository = createSqliteRunCleanupRepository(db);
      repository.schedule(first);
      repository.schedule(second);

      expect(repository.listDue(20, 0)).toEqual([cleanup("a", 10)]);
    },
  );

  test("takes a cleanup out", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10, true));

    expect(repository.take("a")).toEqual(cleanup("a", 10, true));
  });

  test("takes nothing for an unknown run", () => {
    const repository = createSqliteRunCleanupRepository(db);

    expect(repository.take("a")).toBeUndefined();
  });

  test("leaves nothing to take once taken", () => {
    const repository = createSqliteRunCleanupRepository(db);
    repository.schedule(cleanup("a", 10));
    repository.take("a");

    expect(repository.take("a")).toBeUndefined();
  });
});
