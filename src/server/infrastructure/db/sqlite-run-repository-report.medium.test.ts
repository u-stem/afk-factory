import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRun } from "@/server/application/ports/run-repository";
import type { InvestigationReport } from "@/server/domain/investigation";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");
const FINISHED_AT = new Date("2026-12-01T09:30:00.456Z");

const REPORT: InvestigationReport = {
  overview: "What the cache does.",
  conclusion: "The cache is stale.",
  confidence: "high",
  confidenceReason: "I read the code and ran the tests.",
  findings: [
    { title: "Cache", body: "It never expires.", references: ["a.ts:1"] },
  ],
  scope: ["Read src/cache/"],
  unverified: ["Production"],
  nextSteps: ["Add a TTL"],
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
    source: "ui",
    title: `Title of ${id}`,
    kind: "investigation",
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

describe("the investigation report of a run", () => {
  test("reads back a report that was written", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { report: REPORT });

    expect(repository.findById("run-1")?.report).toEqual(REPORT);
  });

  test("does not read the report of the latest runs that a list shows", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { report: REPORT });

    expect(repository.listLatest(["item-a"]).get("item-a")).not.toHaveProperty(
      "report",
    );
  });

  test("lists the latest runs when a stored report cannot be read", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET report = '{broken' WHERE id = 'run-1'`);

    expect(repository.listLatest(["item-a"]).get("item-a")?.id).toBe("run-1");
  });

  test("leaves the report alone when a change does not name it", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { report: REPORT });

    repository.update("run-1", { fixCount: 1 });

    expect(repository.findById("run-1")?.report).toEqual(REPORT);
  });

  describe("a stored report that cannot be read", () => {
    function setUpBroken() {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2 }));
      repository.update("run-2", { report: REPORT });
      db.run(sql`UPDATE runs SET report = '{broken' WHERE id = 'run-1'`);
      return repository;
    }

    test("is read as no report, and the other runs are still read", () => {
      const repository = setUpBroken();

      expect(
        repository.listByWorkItem("item-a").map((run) => run.report),
      ).toEqual([REPORT, null]);
    });

    test("is marked as unreadable, and the other runs are not", () => {
      const repository = setUpBroken();

      expect(
        repository.listByWorkItem("item-a").map((run) => run.reportUnreadable),
      ).toEqual([false, true]);
    });

    test("is not marked for a run that has no report", () => {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));

      expect(repository.findById("run-1")?.reportUnreadable).toBe(false);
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

      expect(lines).toEqual(["Unreadable investigation report in run run-1"]);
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
          sql`UPDATE runs SET report = '{"secret":"x"' WHERE id = 'run-9'`,
        );
        repository.findById("run-9");
      } finally {
        spy.mockRestore();
      }

      expect(lines.join("")).not.toContain("secret");
    });

    test("does not log when a list reads only the summaries", () => {
      const lines: string[] = [];
      const spy = spyOn(console, "error").mockImplementation((line) => {
        lines.push(String(line));
      });
      try {
        const repository = setUpBroken();
        repository.listLatest(["item-a"]);
      } finally {
        spy.mockRestore();
      }

      expect(lines).toEqual([]);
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
        run: { result: "succeeded", report: REPORT, finishedAt: FINISHED_AT },
      },
    );

    expect(repository.findById("run-1")).toMatchObject({
      result: "succeeded",
      report: REPORT,
    });
  });

  test("lists the latest run of each reported item, newest first", () => {
    addWorkItem("item-a", "reported");
    addWorkItem("item-b", "reported");
    addWorkItem("item-c", "done");
    addWorkItem("item-d", "reported");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-a1", { workItemId: "item-a" }));
    repository.add(
      newRun("run-a2", {
        workItemId: "item-a",
        attempt: 2,
        startedAt: FINISHED_AT,
      }),
    );
    repository.add(newRun("run-b1", { workItemId: "item-b" }));
    repository.add(newRun("run-c1", { workItemId: "item-c" }));
    repository.add(newRun("run-d1", { workItemId: "item-d" }));
    for (const id of ["run-a1", "run-a2", "run-b1", "run-c1"]) {
      repository.update(id, { result: "succeeded" });
    }
    repository.update("run-d1", { result: "failed" });

    expect(repository.listReported().map((run) => run.id)).toEqual([
      "run-a2",
      "run-b1",
    ]);
  });

  test("does not list the run of a deleted item", () => {
    addWorkItem("item-a", "reported");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { result: "succeeded" });
    createSqliteWorkItemRepository(db).markDeleted("item-a", FINISHED_AT);

    expect(repository.listReported()).toEqual([]);
  });
});
