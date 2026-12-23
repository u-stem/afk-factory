import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { RunRecording } from "@/server/domain/recording";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRecordingRepository } from "@/server/infrastructure/db/sqlite-run-recording-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-01T00:00:00.000Z");
const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);

const STARTED: RunRecording = {
  runId: "run-1",
  headSha: HEAD_A,
  createdAt: AT,
  state: "started",
};
const RECORDED: RunRecording = {
  runId: "run-1",
  headSha: HEAD_B,
  createdAt: new Date("2026-12-01T01:00:00.000Z"),
  state: "finished",
  outcome: "recorded",
  reason: null,
};
const TIMED_OUT: RunRecording = {
  ...STARTED,
  state: "finished",
  outcome: "not_recorded",
  reason: "timed_out",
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

describe("createSqliteRunRecordingRepository", () => {
  test.each([
    ["a started recording", STARTED],
    ["a finished recording", RECORDED],
    ["a recording that failed", TIMED_OUT],
    [
      "a recording that left the worktree changed",
      { ...RECORDED, needsRestore: true },
    ],
  ])("reads back %s", (_case, saved) => {
    const repository = createSqliteRunRecordingRepository(db);

    repository.save(saved);

    expect(repository.findByRun("run-1")).toEqual(saved);
  });

  test("replaces the record of the same run, even for another commit", () => {
    const repository = createSqliteRunRecordingRepository(db);
    repository.save(TIMED_OUT);

    repository.save(RECORDED);

    expect(repository.findByRun("run-1")).toEqual(RECORDED);
  });

  test("removes the record of one run only", () => {
    const repository = createSqliteRunRecordingRepository(db);
    const other = { ...STARTED, runId: "run-2" };
    repository.save(STARTED);
    repository.save(other);

    repository.remove("run-1");

    expect([
      repository.findByRun("run-1"),
      repository.findByRun("run-2"),
    ]).toEqual([undefined, other]);
  });

  test("lists the records of the runs of one work item", () => {
    const repository = createSqliteRunRecordingRepository(db);
    const other: RunRecording = { ...STARTED, runId: "run-2" };
    repository.save(RECORDED);
    repository.save(other);

    expect([
      repository.listByWorkItem("item-1"),
      repository.listByWorkItem("item-2"),
    ]).toEqual([
      new Map<string, RunRecording>([
        ["run-1", RECORDED],
        ["run-2", other],
      ]),
      new Map(),
    ]);
  });

  test.each([
    ["an unknown state", sql`state = 'paused'`],
    ["an unknown outcome", sql`outcome = 'other'`],
    ["a result with a reason", sql`reason = 'timed_out'`],
    ["an unknown reason", sql`outcome = 'not_recorded', reason = 'other'`],
  ])("reads a record with %s as one without a video", (_case, change) => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const repository = createSqliteRunRecordingRepository(db);
    repository.save(RECORDED);
    db.run(sql`UPDATE run_recordings SET ${change}`);

    const read = repository.findByRun("run-1");
    const messages = logged.mock.calls.flat();
    logged.mockRestore();

    expect([read, messages]).toEqual([
      {
        ...RECORDED,
        outcome: "not_recorded",
        reason: "unreadable_record",
      },
      ["Unreadable recording record in run run-1"],
    ]);
  });
});
