import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { RunScreenshots } from "@/server/domain/screenshots";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunScreenshotsRepository } from "@/server/infrastructure/db/sqlite-run-screenshots-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-01T00:00:00.000Z");

const BASE = {
  runId: "run-1",
  headSha: "a".repeat(40),
  // 見本を書いた実行は、親のタスクと一緒に消えていることがある。
  mockupRunId: "run-that-is-gone",
  mockupApproved: true,
  createdAt: AT,
} as const;
const STARTED: RunScreenshots = { ...BASE, state: "started" };
const CAPTURED: RunScreenshots = {
  ...BASE,
  headSha: "b".repeat(40),
  mockupApproved: false,
  state: "finished",
  outcome: "captured",
  reason: null,
  screens: [
    { name: "設定", wide: true, narrow: true },
    { name: "一覧", wide: true, narrow: true },
  ],
};
const PARTIAL: RunScreenshots = {
  ...BASE,
  state: "finished",
  outcome: "partial",
  reason: "missing_images",
  screens: [{ name: "設定", wide: true, narrow: false }],
};
const NOT_CAPTURED: RunScreenshots = {
  ...BASE,
  state: "finished",
  outcome: "not_captured",
  reason: "no_script",
  screens: null,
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

describe("createSqliteRunScreenshotsRepository", () => {
  test.each([
    ["a started record", STARTED],
    ["all the images", CAPTURED],
    ["some of the images", PARTIAL],
    ["no images", NOT_CAPTURED],
    [
      "images that left the worktree changed",
      { ...PARTIAL, needsRestore: true },
    ],
  ])("reads back %s", (_case, saved) => {
    const repository = createSqliteRunScreenshotsRepository(db);

    repository.save(saved);

    expect(repository.findByRun("run-1")).toEqual(saved);
  });

  test.each([
    ["a result over the started record", STARTED, CAPTURED],
    ["a started record over a result", CAPTURED, STARTED],
  ])("replaces the whole row: %s", (_case, earlier, later) => {
    const repository = createSqliteRunScreenshotsRepository(db);
    repository.save(earlier);

    repository.save(later);

    expect(repository.findByRun("run-1")).toEqual(later);
  });

  test("removes the record of one run only", () => {
    const repository = createSqliteRunScreenshotsRepository(db);
    const other = { ...STARTED, runId: "run-2" };
    repository.save(STARTED);
    repository.save(other);

    repository.remove("run-1");

    expect([
      repository.findByRun("run-1"),
      repository.findByRun("run-2"),
    ]).toEqual([undefined, other]);
  });

  test.each([
    ["an unknown state", CAPTURED, sql`state = 'paused'`],
    ["an unknown outcome", CAPTURED, sql`outcome = 'other'`],
    ["all the images and a reason", CAPTURED, sql`reason = 'timed_out'`],
    ["all the images and no screens", CAPTURED, sql`screens = NULL`],
    ["an empty list of screens", CAPTURED, sql`screens = '[]'`],
    ["broken screens", CAPTURED, sql`screens = '[{'`],
    ["screens of another shape", CAPTURED, sql`screens = '[{"name":"a"}]'`],
    ["some of the images and no reason", PARTIAL, sql`reason = NULL`],
    ["some of the images and an unknown reason", PARTIAL, sql`reason = 'x'`],
    ["no images and an unknown reason", NOT_CAPTURED, sql`reason = 'x'`],
    ["no images and screens", NOT_CAPTURED, sql`screens = '[]'`],
  ])("reads a record with %s as one without images", (_case, saved, change) => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const repository = createSqliteRunScreenshotsRepository(db);
    repository.save(saved);
    db.run(sql`UPDATE run_screenshots SET ${change}`);

    const read = repository.findByRun("run-1");
    const messages = logged.mock.calls.flat();
    logged.mockRestore();

    expect([read, messages]).toEqual([
      {
        ...saved,
        state: "finished",
        outcome: "not_captured",
        reason: "unreadable_record",
        screens: null,
      },
      ["Unreadable screenshots record in run run-1"],
    ]);
  });
});
