import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewRun } from "@/server/application/ports/run-repository";
import type { RiskAssessment } from "@/server/domain/risk-tier";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");
const FINISHED_AT = new Date("2026-12-01T09:30:00.456Z");

const RISK: RiskAssessment = {
  tier: "high",
  reasons: ["migrations", "large_change"],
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

describe("the risk of a run", () => {
  test("is empty for a run that has not recorded one", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")?.risk).toBeNull();
  });

  test("reads back a risk that was written", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { risk: RISK });

    expect(repository.findById("run-1")?.risk).toEqual(RISK);
  });

  test("is stored as a tier and a JSON array of reasons", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { risk: RISK });

    // `db.get` は行を配列で返すので、オブジェクトで読める `db.all` を使う。
    expect(
      db.all<{ risk_tier: string; risk_reasons: string }>(
        sql`SELECT risk_tier, risk_reasons FROM runs WHERE id = 'run-1'`,
      ),
    ).toEqual([
      { risk_tier: "high", risk_reasons: JSON.stringify(RISK.reasons) },
    ]);
  });

  test("is left alone when a change does not name it", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { risk: RISK });

    repository.update("run-1", { fixCount: 1 });

    expect(repository.findById("run-1")?.risk).toEqual(RISK);
  });

  test("is not read for the latest runs that a list shows", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { risk: RISK });

    expect(repository.listLatest(["item-a"]).get("item-a")).not.toHaveProperty(
      "risk",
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
        run: { result: "succeeded", risk: RISK, finishedAt: FINISHED_AT },
      },
    );

    expect(repository.findById("run-1")).toMatchObject({
      result: "succeeded",
      risk: RISK,
    });
  });

  describe("a stored risk that cannot be read", () => {
    function setUpBroken() {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2 }));
      repository.update("run-2", { risk: RISK });
      db.run(
        sql`UPDATE runs SET risk_tier = 'critical', risk_reasons = '[]' WHERE id = 'run-1'`,
      );
      return repository;
    }

    test("is read as no risk, and the other runs are still read", () => {
      const repository = setUpBroken();

      expect(
        repository.listByWorkItem("item-a").map((run) => run.risk),
      ).toEqual([RISK, null]);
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

      expect(lines).toEqual(["Unreadable risk tier in run run-1"]);
    });
  });
});

describe("the reasons of the post-PR review requested automatically", () => {
  test("are empty for a run that has not requested one", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")?.autoReviewReasons).toBeNull();
  });

  test("read back the reasons that were written", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {
      autoReviewReasons: ["high_risk", "many_lines"],
    });

    expect(repository.findById("run-1")?.autoReviewReasons).toEqual([
      "high_risk",
      "many_lines",
    ]);
  });

  test("read a stored value that cannot be read back as no record", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET auto_review_reasons = '{' WHERE id = 'run-1'`);

    expect(repository.findById("run-1")?.autoReviewReasons).toBeNull();
  });
});
