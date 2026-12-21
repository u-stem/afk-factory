import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createRecentFinishedRuns } from "@/server/application/recent-finished-runs";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-07T09:00:00.000Z");
const FINISHED_AT = new Date("2026-12-07T09:30:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 実際の保存先を、`main.ts` と同じ形で包む。
function setUp() {
  const rawRuns = createSqliteRunRepository(db);
  const cache = createRecentFinishedRuns({ runs: rawRuns });
  const items = cache.trackWorkItems(createSqliteWorkItemRepository(db));
  const runs = cache.trackRuns(rawRuns);
  items.add({
    id: "item-a",
    source: "ui",
    title: "Title of item-a",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "running",
    createdAt: AT,
    updatedAt: AT,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: AT,
  });
  return { cache, items, runs };
}

describe("createRecentFinishedRuns with the SQLite repositories", () => {
  test("starts without a finished run", () => {
    const { cache } = setUp();

    expect(cache.recent()).toEqual([]);
  });

  test("sees a run that finished through the run repository", () => {
    const { cache, runs } = setUp();
    cache.recent();

    runs.update("run-1", { result: "failed", finishedAt: FINISHED_AT });

    expect(cache.recent().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("sees a run that finished together with its work item", () => {
    const { cache, items } = setUp();
    cache.recent();

    items.setStatus("item-a", "running", "failed", {
      at: FINISHED_AT,
      actor: "factory",
      reason: "checks_failed",
      runId: "run-1",
      run: {
        result: "failed",
        failureKind: "checks_failed",
        finishedAt: FINISHED_AT,
      },
    });

    expect(cache.recent().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("sees a run that a person canceled", () => {
    const { cache, items } = setUp();
    cache.recent();

    items.finish("item-a", "running", "canceled", {
      at: FINISHED_AT,
      actor: "human",
      reason: "cancel",
      runId: "run-1",
      run: { result: "canceled", finishedAt: FINISHED_AT },
    });

    expect(cache.recent().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("leaves out a failed revision run, so that it does not join a repeated failure", () => {
    const { cache, runs } = setUp();
    runs.update("run-1", { result: "failed", finishedAt: FINISHED_AT });
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-2",
      workItemId: "item-a",
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AT,
    });

    runs.update("run-2", {
      originRunId: "run-1",
      result: "failed",
      failureKind: "branch_diverged",
      finishedAt: new Date(FINISHED_AT.getTime() + 1000),
    });

    expect(cache.recent().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("reads the finished runs again after a restart", () => {
    const { runs } = setUp();
    runs.update("run-1", { result: "failed", finishedAt: FINISHED_AT });

    const restarted = createRecentFinishedRuns({
      runs: createSqliteRunRepository(db),
    });

    expect(restarted.recent().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("drops the runs of work items that are purged", () => {
    const { cache, items, runs } = setUp();
    runs.update("run-1", { result: "failed", finishedAt: FINISHED_AT });
    cache.recent();
    items.markDeleted("item-a", AT);

    items.purgeDeletedBefore(AT.getTime(), AT.getTime());

    expect(cache.recent()).toEqual([]);
  });
});
