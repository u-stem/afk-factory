import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { MutationTest } from "@/server/domain/mutation-test";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteMutationTestRepository } from "@/server/infrastructure/db/sqlite-mutation-test-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-01T00:00:00.000Z");
const LATER = new Date("2026-12-01T01:00:00.000Z");
const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);

const STARTED: MutationTest = {
  runId: "run-1",
  headSha: HEAD_A,
  createdAt: AT,
  state: "started",
};
const REPORTED: MutationTest = {
  runId: "run-1",
  headSha: HEAD_A,
  createdAt: LATER,
  state: "finished",
  outcome: "reported",
  reason: null,
  mutantCount: 42,
  handedCount: 7,
};
const TIMED_OUT: MutationTest = {
  runId: "run-1",
  headSha: HEAD_B,
  createdAt: AT,
  state: "finished",
  outcome: "no_result",
  reason: "timed_out",
  mutantCount: null,
  handedCount: null,
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteWorkItemRepository(db).add({
    id: "item-1",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: AT,
    updatedAt: AT,
  });
  for (const [index, id] of ["run-1", "run-2"].entries()) {
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId: "item-1",
      attempt: index + 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AT,
      ...(index === 0 ? { result: "failed", finishedAt: AT } : {}),
    });
  }
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteMutationTestRepository", () => {
  test.each([
    ["a started test", STARTED],
    ["a test with a report", REPORTED],
    ["a test without a result", TIMED_OUT],
  ])("reads back %s", (_case, saved) => {
    const repository = createSqliteMutationTestRepository(db);

    repository.save(saved);

    expect(repository.listByRun("run-1")).toEqual([saved]);
  });

  test("replaces the record of the same commit of the same run", () => {
    const repository = createSqliteMutationTestRepository(db);
    repository.save(STARTED);

    repository.save(REPORTED);

    expect(repository.listByRun("run-1")).toEqual([REPORTED]);
  });

  test("lists the records of one run from the oldest", () => {
    const repository = createSqliteMutationTestRepository(db);
    repository.save(REPORTED);
    repository.save(TIMED_OUT);
    repository.save({ ...STARTED, runId: "run-2" });

    expect(repository.listByRun("run-1")).toEqual([TIMED_OUT, REPORTED]);
  });

  test("drops a started record", () => {
    const repository = createSqliteMutationTestRepository(db);
    repository.save(STARTED);

    repository.dropStarted("run-1", HEAD_A);

    expect(repository.listByRun("run-1")).toEqual([]);
  });

  test("does not drop a finished record", () => {
    const repository = createSqliteMutationTestRepository(db);
    repository.save(REPORTED);

    repository.dropStarted("run-1", HEAD_A);

    expect(repository.listByRun("run-1")).toEqual([REPORTED]);
  });

  test.each([
    ["an unknown state", sql`state = 'paused'`],
    ["an unknown outcome", sql`outcome = 'other'`],
    ["a result without the counts", sql`mutant_count = NULL`],
    ["a result with a reason", sql`reason = 'timed_out'`],
    ["an unknown reason", sql`outcome = 'no_result', reason = 'other'`],
  ])("reads a record with %s as one without a result", (_case, change) => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const repository = createSqliteMutationTestRepository(db);
    repository.save(REPORTED);
    db.run(sql`UPDATE run_mutation_tests SET ${change}`);

    const read = repository.listByRun("run-1");
    const messages = logged.mock.calls.flat();
    logged.mockRestore();

    expect([read, messages]).toEqual([
      [
        {
          runId: "run-1",
          headSha: HEAD_A,
          createdAt: LATER,
          state: "finished",
          outcome: "no_result",
          reason: "unreadable_record",
          mutantCount: null,
          handedCount: null,
        },
      ],
      ["Unreadable mutation test record in run run-1"],
    ]);
  });
});
