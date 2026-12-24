import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRun } from "@/server/application/ports/run-repository";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");
const FINISHED_AT = new Date("2026-12-01T09:30:00.456Z");

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      label: "imo",
      depth: null,
      aspect: null,
      title: "Reads twice",
      body: "The second read can be stale.",
      checked: [],
    },
  ],
  unverified: ["The tests were not run"],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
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
    source: "github_pull_request",
    title: `Title of ${id}`,
    kind: "review",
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
    branch: "chore/afk-1",
    startedAt: STARTED_AT,
    extensionRepository: null,
    extensionSha: null,
    ...overrides,
  };
}

describe("the review report of a run", () => {
  test("reads back a report that was written", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { reviewReport: REPORT });

    expect(repository.findById("run-1")?.reviewReport).toEqual(REPORT);
  });

  test("keeps the review report apart from the investigation report", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { reviewReport: REPORT });

    expect(repository.findById("run-1")?.report).toBeNull();
  });

  test("does not read the review report of the latest runs that a list shows", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { reviewReport: REPORT });

    expect(repository.listLatest(["item-a"]).get("item-a")).not.toHaveProperty(
      "reviewReport",
    );
  });

  test("leaves the report alone when a change does not name it", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { reviewReport: REPORT });

    repository.update("run-1", { fixCount: 1 });

    expect(repository.findById("run-1")?.reviewReport).toEqual(REPORT);
  });

  describe("a stored report that cannot be read", () => {
    function setUpBroken() {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2 }));
      repository.update("run-2", { reviewReport: REPORT });
      db.run(sql`UPDATE runs SET review_report = '{broken' WHERE id = 'run-1'`);
      return repository;
    }

    test("is read as no report, and the other runs are still read", () => {
      const repository = setUpBroken();

      expect(
        repository.listByWorkItem("item-a").map((run) => run.reviewReport),
      ).toEqual([REPORT, null]);
    });

    test("is marked as unreadable, and the other runs are not", () => {
      const repository = setUpBroken();

      expect(
        repository
          .listByWorkItem("item-a")
          .map((run) => run.reviewReportUnreadable),
      ).toEqual([false, true]);
    });

    test("is not marked for a run that has no report", () => {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));

      expect(repository.findById("run-1")?.reviewReportUnreadable).toBe(false);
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

      expect(lines).toEqual(["Unreadable review report in run run-1"]);
    });

    test("does not put the stored text in the log", () => {
      const lines: string[] = [];
      const spy = spyOn(console, "error").mockImplementation((line) => {
        lines.push(String(line));
      });
      try {
        addWorkItem("item-a");
        const repository = createSqliteRunRepository(db);
        repository.add(newRun("run-9"));
        db.run(
          sql`UPDATE runs SET review_report = '{"secret":"x"' WHERE id = 'run-9'`,
        );
        repository.findById("run-9");
      } finally {
        spy.mockRestore();
      }

      expect(lines.join("")).not.toContain("secret");
    });
  });

  test("writes the report with the status of the item, in one transaction", () => {
    addWorkItem("item-a", "running");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    createSqliteWorkItemRepository(db).setStatus(
      "item-a",
      "running",
      "reported",
      {
        at: FINISHED_AT,
        actor: "factory",
        reason: "reported",
        runId: "run-1",
        run: {
          result: "succeeded",
          reviewReport: REPORT,
          finishedAt: FINISHED_AT,
        },
      },
    );

    expect(repository.findById("run-1")).toMatchObject({
      result: "succeeded",
      reviewReport: REPORT,
    });
  });
});
