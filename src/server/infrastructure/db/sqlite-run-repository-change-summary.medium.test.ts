import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRun } from "@/server/application/ports/run-repository";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");
const FINISHED_AT = new Date("2026-12-01T09:30:00.456Z");

const SUMMARY: ChangeSummary = {
  fileCount: 4,
  addedLines: 120,
  deletedLines: 7,
  binaryFileCount: 1,
  productionLines: null,
  flags: [{ kind: "dependencies", count: 2 }],
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function addWorkItem(id: string, status: NewWorkItem["status"] = "todo") {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: STARTED_AT,
    updatedAt: STARTED_AT,
  });
}

function newRun(id: string, overrides: Partial<NewRun> = {}): NewRun {
  return {
    id,
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: STARTED_AT,
    extensionRepository: null,
    extensionSha: null,
    ...overrides,
  };
}

describe("the change summary of a run", () => {
  test("is empty for a run that has not recorded one", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")?.changeSummary).toBeNull();
  });

  test("reads back a summary that was written", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { changeSummary: SUMMARY });

    expect(repository.findById("run-1")?.changeSummary).toEqual(SUMMARY);
  });

  test("is stored as a JSON string of the summary alone", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { changeSummary: SUMMARY });

    // `db.get` は行を配列で返すので、オブジェクトで読める `db.all` を使う。
    expect(
      db.all<{ change_summary: string }>(
        sql`SELECT change_summary FROM runs WHERE id = 'run-1'`,
      ),
    ).toEqual([{ change_summary: JSON.stringify(SUMMARY) }]);
  });

  test("is left alone when a change does not name it", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { changeSummary: SUMMARY });

    repository.update("run-1", { fixCount: 1 });

    expect(repository.findById("run-1")?.changeSummary).toEqual(SUMMARY);
  });

  test("is not read for the latest runs that a list shows", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { changeSummary: SUMMARY });

    expect(repository.listLatest(["item-a"]).get("item-a")).not.toHaveProperty(
      "changeSummary",
    );
  });

  test("is written with the status of the item, in one transaction", () => {
    addWorkItem("item-a", "running");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    createSqliteWorkItemRepository(db).setStatus(
      "item-a",
      "running",
      "in_review",
      {
        at: FINISHED_AT,
        actor: "factory",
        reason: "pr_created",
        runId: "run-1",
        run: {
          result: "succeeded",
          changeSummary: SUMMARY,
          finishedAt: FINISHED_AT,
        },
      },
    );

    expect(repository.findById("run-1")).toMatchObject({
      result: "succeeded",
      changeSummary: SUMMARY,
    });
  });

  describe("a stored summary that cannot be read", () => {
    function setUpBroken() {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2 }));
      repository.update("run-2", { changeSummary: SUMMARY });
      db.run(
        sql`UPDATE runs SET change_summary = '{"fileCount":1}' WHERE id = 'run-1'`,
      );
      return repository;
    }

    test("is read as no summary, and the other runs are still read", () => {
      const repository = setUpBroken();

      expect(
        repository.listByWorkItem("item-a").map((run) => run.changeSummary),
      ).toEqual([SUMMARY, null]);
    });

    test("logs one fixed line with the id of the run, once", () => {
      const lines: string[] = [];
      const spy = spyOn(console, "error").mockImplementation((line) => {
        lines.push(String(line));
      });
      try {
        const repository = setUpBroken();
        repository.listByWorkItem("item-a");
        repository.findById("run-1");
      } finally {
        spy.mockRestore();
      }

      expect(lines).toEqual(["Unreadable change summary in run run-1"]);
    });
  });
});
