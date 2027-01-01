import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import {
  isFailureKind,
  isPauseReason,
  isRunPhase,
  isRunResult,
} from "@/server/domain/run";

const MIGRATIONS_FOLDER = join(import.meta.dir, "migrations");

const FILL_NUMBER_MIGRATION = "0010_fill_work_item_number.sql";

// drizzle が文を分けるときの区切り。
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";

const numberRows = z.array(z.object({ id: z.string(), number: z.number() }));
const counterRows = z.array(z.object({ last_value: z.number() }));

let db: Database;

beforeEach(() => {
  db = new Database(":memory:");
});

afterEach(() => {
  db.close();
});

// マイグレーションの SQL を、drizzle と同じく区切りごとの文に分けて流す。
function runMigration(file: string): void {
  const text = readFileSync(join(MIGRATIONS_FOLDER, file), "utf8");
  for (const statement of text.split(STATEMENT_BREAKPOINT)) {
    db.run(statement);
  }
}

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_FOLDER)
    .filter((file) => file.endsWith(".sql"))
    .sort();
}

// タスクの番号を空にしたまま、この番号のマイグレーションの直前まで流す。
function migrateBefore(file: string): void {
  for (const name of migrationFiles()) {
    if (name === file) return;
    runMigration(name);
  }
}

function insertItem(id: string, createdAt: number): void {
  db.run(
    `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at)
     VALUES (?, 't', 'feature', '', 0, 'todo', ?, ?)`,
    [id, createdAt, createdAt],
  );
}

function numbersById(): Record<string, number> {
  const rows = numberRows.parse(
    db.query("SELECT id, number FROM work_items").all(),
  );
  return Object.fromEntries(rows.map((row) => [row.id, row.number]));
}

function counterValue(): number | undefined {
  const rows = counterRows.parse(
    db
      .query("SELECT last_value FROM counters WHERE name = 'work_item_number'")
      .all(),
  );
  return rows[0]?.last_value;
}

describe("0010_fill_work_item_number", () => {
  beforeEach(() => {
    migrateBefore(FILL_NUMBER_MIGRATION);
    insertItem("b", 1);
    insertItem("a", 1);
    insertItem("c", 0);
    runMigration(FILL_NUMBER_MIGRATION);
  });

  test("fills numbers in creation order, breaking ties by id", () => {
    expect(numbersById()).toEqual({ c: 1, a: 2, b: 3 });
  });

  test("sets the counter to the number of rows", () => {
    expect(counterValue()).toBe(3);
  });
});

describe("0010_fill_work_item_number on an empty table", () => {
  test("sets the counter to 0", () => {
    migrateBefore(FILL_NUMBER_MIGRATION);

    runMigration(FILL_NUMBER_MIGRATION);

    expect(counterValue()).toBe(0);
  });
});

const FILL_FINISHED_AT_MIGRATION = "0016_fill_work_item_finished_at.sql";

const finishedAtRows = z.array(
  z.object({ id: z.string(), finished_at: z.number().nullable() }),
);

describe("0016_fill_work_item_finished_at", () => {
  // 状態と更新日時を決めたタスクを足す。番号は足した順に振る。
  function insertWithStatus(id: string, status: string, updatedAt: number) {
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES (?, 't', 'feature', '', 0, ?, 0, ?, (SELECT COUNT(*) + 1 FROM work_items))`,
      [id, status, updatedAt],
    );
  }

  function insertRun(
    id: string,
    workItemId: string,
    attempt: number,
    finishedAt: number | null,
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, finished_at, active_ms, cost_usd)
       VALUES (?, ?, ?, 'acme/web', 'b', 'publishing', 0, 'succeeded', 0, ?, 0, 0)`,
      [id, workItemId, attempt, finishedAt],
    );
  }

  function finishedAtById(): Record<string, number | null> {
    const rows = finishedAtRows.parse(
      db.query("SELECT id, finished_at FROM work_items").all(),
    );
    return Object.fromEntries(rows.map((row) => [row.id, row.finished_at]));
  }

  beforeEach(() => {
    migrateBefore(FILL_FINISHED_AT_MIGRATION);
    insertWithStatus("done", "done", 1);
    insertRun("done-1", "done", 1, 10);
    insertRun("done-2", "done", 2, 20);
    insertWithStatus("canceled", "canceled", 1);
    insertRun("canceled-1", "canceled", 1, 30);
    insertWithStatus("no-run", "done", 40);
    insertWithStatus("unfinished-run", "canceled", 50);
    insertRun("unfinished-run-1", "unfinished-run", 1, null);
    insertWithStatus("todo", "todo", 1);
    insertRun("todo-1", "todo", 1, 60);
    insertWithStatus("doubled", "done", 1);
    insertRun("doubled-a", "doubled", 1, 70);
    insertRun("doubled-b", "doubled", 1, 80);
    runMigration(FILL_FINISHED_AT_MIGRATION);
  });

  test.each([
    ["the latest attempt of a done item", "done", 20],
    ["a canceled item", "canceled", 30],
    ["the larger run id for the same attempt", "doubled", 80],
  ])("takes the finish time of the latest run (%s)", (_case, id, expected) => {
    expect(finishedAtById()[id]).toBe(expected);
  });

  test.each([
    ["no run", "no-run", 40],
    ["a run without a finish time", "unfinished-run", 50],
  ])(
    "falls back to the update time of a finished item (%s)",
    (_case, id, expected) => {
      expect(finishedAtById()[id]).toBe(expected);
    },
  );

  test("leaves an unfinished item unfinished", () => {
    expect(finishedAtById()["todo"]).toBeNull();
  });
});

const PAUSE_INTERRUPTED_MIGRATION = "0019_pause_interrupted_runs.sql";

const runStateRows = z.array(
  z.object({
    id: z.string(),
    result: z.string(),
    pause_reason: z.string().nullable(),
    paused_at: z.number().nullable(),
    failure_kind: z.string().nullable(),
    failure_detail: z.string().nullable(),
    failed_check: z.string().nullable(),
    finished_at: z.number().nullable(),
  }),
);
const statusRows = z.array(z.object({ id: z.string(), status: z.string() }));
const historyRows = z.array(
  z.object({
    id: z.number(),
    work_item_id: z.string(),
    from_status: z.string(),
    to_status: z.string(),
    changed_at: z.number(),
    run_id: z.string().nullable(),
    reason: z.string(),
    actor: z.string(),
  }),
);

describe("0019_pause_interrupted_runs", () => {
  function insertItem(id: string, status: string) {
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES (?, 't', 'feature', '', 0, ?, 0, 0, (SELECT COUNT(*) + 1 FROM work_items))`,
      [id, status],
    );
  }

  // 検証の名前は、どの行にも残しておき、消えるかどうかを確かめる。
  function insertFailedRun(
    id: string,
    workItemId: string,
    attempt: number,
    failureKind: string,
    finishedAt: number | null,
    startedAt = 0,
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, failure_kind, failure_detail, failed_check, started_at, finished_at, active_ms, cost_usd)
       VALUES (?, ?, ?, 'acme/web', 'b', 'fixing', 1, 'failed', ?, 'stopped', 'lint', ?, ?, 0, 0)`,
      [id, workItemId, attempt, failureKind, startedAt, finishedAt],
    );
  }

  function runState(id: string) {
    return runStateRows
      .parse(
        db
          .query(
            "SELECT id, result, pause_reason, paused_at, failure_kind, failure_detail, failed_check, finished_at FROM runs",
          )
          .all(),
      )
      .find((row) => row.id === id);
  }

  function statusOf(id: string) {
    return statusRows
      .parse(db.query("SELECT id, status FROM work_items").all())
      .find((row) => row.id === id)?.status;
  }

  beforeEach(() => {
    migrateBefore(PAUSE_INTERRUPTED_MIGRATION);
    insertItem("stopped", "failed");
    insertFailedRun("stopped-1", "stopped", 1, "interrupted", 10);
    insertItem("retried", "failed");
    insertFailedRun("retried-1", "retried", 1, "interrupted", 20);
    insertFailedRun("retried-2", "retried", 2, "checks_failed", 30);
    insertItem("waiting", "todo");
    insertFailedRun("waiting-1", "waiting", 1, "interrupted", 40);
    insertItem("unfinished", "failed");
    insertFailedRun("unfinished-1", "unfinished", 1, "interrupted", null, 5);
    runMigration(PAUSE_INTERRUPTED_MIGRATION);
  });

  test("pauses the item of the latest interrupted run", () => {
    expect(statusOf("stopped")).toBe("paused");
  });

  test("pauses the latest interrupted run at the time it stopped", () => {
    expect(runState("stopped-1")).toEqual({
      id: "stopped-1",
      result: "paused",
      pause_reason: "factory_stopped",
      paused_at: 10,
      failure_kind: null,
      failure_detail: null,
      failed_check: null,
      finished_at: null,
    });
  });

  test("pauses a run without a finish time at the time it started", () => {
    expect(runState("unfinished-1")?.paused_at).toBe(5);
  });

  test("records the change in the history", () => {
    expect(
      historyRows.parse(
        db
          .query(
            "SELECT * FROM work_item_status_changes WHERE work_item_id = 'stopped'",
          )
          .all(),
      ),
    ).toEqual([
      {
        id: expect.any(Number),
        work_item_id: "stopped",
        from_status: "failed",
        to_status: "paused",
        changed_at: 10,
        run_id: "stopped-1",
        reason: "factory_stopped",
        actor: "factory",
      },
    ]);
  });

  test("records a change without a finish time at the time the run started", () => {
    expect(
      historyRows
        .parse(db.query("SELECT * FROM work_item_status_changes").all())
        .find((row) => row.run_id === "unfinished-1")?.changed_at,
    ).toBe(5);
  });

  test.each([
    ["an older run of a failed item", "retried-1"],
    ["a run of an item that moved on", "waiting-1"],
  ])("turns other interrupted runs into agent errors (%s)", (_case, id) => {
    expect(runState(id)?.failure_kind).toBe("agent_error");
  });

  test.each([
    ["an older run of a failed item", "retried-1"],
    ["a run of an item that moved on", "waiting-1"],
  ])("keeps the detail of an agent error (%s)", (_case, id) => {
    expect(runState(id)?.failure_detail).toBe("stopped");
  });

  test.each([
    ["an older run of a failed item", "retried-1"],
    ["a run of an item that moved on", "waiting-1"],
  ])("clears the failed check of an agent error (%s)", (_case, id) => {
    expect(runState(id)?.failed_check).toBeNull();
  });

  test("leaves a run that was not interrupted", () => {
    expect(runState("retried-2")).toEqual({
      id: "retried-2",
      result: "failed",
      pause_reason: null,
      paused_at: null,
      failure_kind: "checks_failed",
      failure_detail: "stopped",
      failed_check: "lint",
      finished_at: 30,
    });
  });

  test("leaves an item whose latest run was not interrupted", () => {
    expect(statusOf("retried")).toBe("failed");
  });
});

const REPLACE_USAGE_LIMITED_MIGRATION =
  "0020_replace_usage_limited_failures.sql";

const failureRows = z.array(
  z.object({
    id: z.string(),
    failure_kind: z.string().nullable(),
    failure_detail: z.string().nullable(),
  }),
);

describe("0020_replace_usage_limited_failures", () => {
  function insertFailedRun(id: string, attempt: number, failureKind: string) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, failure_kind, failure_detail, started_at, finished_at, active_ms, cost_usd)
       VALUES (?, 'item', ?, 'acme/web', 'b', 'implementing', 0, 'failed', ?, 'limited', 0, 0, 0, 0)`,
      [id, attempt, failureKind],
    );
  }

  function failureOf(id: string) {
    return failureRows
      .parse(
        db.query("SELECT id, failure_kind, failure_detail FROM runs").all(),
      )
      .find((row) => row.id === id);
  }

  beforeEach(() => {
    migrateBefore(REPLACE_USAGE_LIMITED_MIGRATION);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item', 't', 'feature', '', 0, 'failed', 0, 0, 1)`,
    );
    insertFailedRun("limited", 1, "usage_limited");
    insertFailedRun("other", 2, "checks_failed");
    runMigration(REPLACE_USAGE_LIMITED_MIGRATION);
  });

  test("turns usage-limit failures into agent errors", () => {
    expect(failureOf("limited")).toEqual({
      id: "limited",
      failure_kind: "agent_error",
      failure_detail: "limited",
    });
  });

  test("leaves other failures", () => {
    expect(failureOf("other")?.failure_kind).toBe("checks_failed");
  });
});

describe("0022_add_repository_github_check", () => {
  beforeEach(() => {
    for (const file of migrationFiles()) runMigration(file);
    db.run(
      "INSERT INTO products (id, name, created_at, updated_at) VALUES ('p', 'p', 0, 0)",
    );
  });

  function insertRepository(
    id: string,
    fullName: string,
    githubId: string | null,
  ) {
    db.run(
      "INSERT INTO repositories (id, product_id, full_name, created_at, github_id) VALUES (?, 'p', ?, 0, ?)",
      [id, fullName, githubId],
    );
  }

  test("refuses the same GitHub id twice in one product", () => {
    insertRepository("a", "acme/a", "R_1");

    expect(() => insertRepository("b", "acme/b", "R_1")).toThrow(
      "UNIQUE constraint failed: repositories.product_id, repositories.github_id",
    );
  });

  test("allows many repositories without a GitHub id", () => {
    insertRepository("a", "acme/a", null);

    expect(() => insertRepository("b", "acme/b", null)).not.toThrow();
  });
});

describe("0024_drop_github_owners", () => {
  test("drops the GitHub owner table", () => {
    for (const file of migrationFiles()) runMigration(file);

    expect(
      db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'github_owners'",
        )
        .all(),
    ).toEqual([]);
  });
});

describe("0031_add_work_item_source", () => {
  const ADD_SOURCE_MIGRATION = "0031_add_work_item_source.sql";
  const sourceRows = z.array(z.object({ source: z.string() }));

  test("marks the rows that already exist as made on the screen", () => {
    migrateBefore(ADD_SOURCE_MIGRATION);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );

    runMigration(ADD_SOURCE_MIGRATION);

    expect(
      sourceRows.parse(db.query("SELECT source FROM work_items").all()),
    ).toEqual([{ source: "ui" }]);
  });
});

describe("0037_repair_setup_draft_runs", () => {
  const REPAIR_MIGRATION = "0037_repair_setup_draft_runs.sql";
  const repairedRows = z.array(
    z.object({
      id: z.string(),
      phase: z.string(),
      result: z.string(),
      failure_kind: z.string().nullable(),
      pause_reason: z.string().nullable(),
      paused_at: z.number().nullable(),
      resume_requested_at: z.number().nullable(),
      finished_at: z.number().nullable(),
    }),
  );

  function insertItem(id: string, status: string) {
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES (?, 't', 'setup', '', 0, ?, 0, 0, (SELECT COUNT(*) + 1 FROM work_items))`,
      [id, status],
    );
  }

  // 初期設定の流れが残しうる実行。列は、その流れが書いた値にする。
  function insertRun(
    id: string,
    fields: {
      phase: string;
      result: string;
      failureKind?: string;
      pauseReason?: string;
      pausedAt?: number;
      resumeRequestedAt?: number;
    },
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, failure_kind, failure_detail, pause_reason, paused_at, resume_requested_at, started_at, finished_at, active_ms, cost_usd)
       VALUES (?, ?, 1, 'acme/web', 'chore/afk-1', ?, 0, ?, ?, 'old detail', ?, ?, ?, 5, NULL, 0, 0)`,
      [
        id,
        id,
        fields.phase,
        fields.result,
        fields.failureKind ?? null,
        fields.pauseReason ?? null,
        fields.pausedAt ?? null,
        fields.resumeRequestedAt ?? null,
      ],
    );
  }

  function runOf(id: string) {
    return repairedRows
      .parse(
        db
          .query(
            "SELECT id, phase, result, failure_kind, pause_reason, paused_at, resume_requested_at, finished_at FROM runs",
          )
          .all(),
      )
      .find((row) => row.id === id);
  }

  function statusOf(id: string) {
    return statusRows
      .parse(db.query("SELECT id, status FROM work_items").all())
      .find((row) => row.id === id)?.status;
  }

  beforeEach(() => {
    migrateBefore(REPAIR_MIGRATION);
    insertItem("approval", "paused");
    insertRun("approval", {
      phase: "drafting",
      result: "paused",
      pauseReason: "draft_approval",
      pausedAt: 50,
      resumeRequestedAt: 60,
    });
    insertItem("drafting", "running");
    insertRun("drafting", { phase: "drafting", result: "running" });
    insertItem("invalid", "failed");
    insertRun("invalid", {
      phase: "drafting",
      result: "failed",
      failureKind: "invalid_draft",
    });
    insertItem("no-checks", "failed");
    insertRun("no-checks", {
      phase: "drafting",
      result: "failed",
      failureKind: "no_checks",
    });
    insertItem("exists", "failed");
    insertRun("exists", {
      phase: "preparing",
      result: "failed",
      failureKind: "config_exists",
    });
    insertItem("ordinary", "paused");
    insertRun("ordinary", {
      phase: "implementing",
      result: "paused",
      pauseReason: "usage_limit",
      pausedAt: 70,
    });
    insertItem("canceled", "canceled");
    insertRun("canceled", {
      phase: "drafting",
      result: "canceled",
      pauseReason: "draft_approval",
      pausedAt: 80,
    });
    runMigration(REPAIR_MIGRATION);
  });

  test("turns a run that waited for the approval into a failed run", () => {
    expect(runOf("approval")).toEqual({
      id: "approval",
      phase: "preparing",
      result: "failed",
      failure_kind: "agent_error",
      pause_reason: null,
      paused_at: null,
      resume_requested_at: null,
      finished_at: 50,
    });
  });

  test("turns a run that was drafting into a failed run that finished when it started", () => {
    expect(runOf("drafting")).toMatchObject({
      phase: "preparing",
      result: "failed",
      failure_kind: "agent_error",
      finished_at: 5,
    });
  });

  test.each([["approval"], ["drafting"]])(
    "puts the item of the run %s into the failed state",
    (id) => {
      expect(statusOf(id)).toBe("failed");
    },
  );

  test("records the change in the history", () => {
    expect(
      historyRows
        .parse(
          db
            .query(
              "SELECT * FROM work_item_status_changes WHERE work_item_id = 'approval'",
            )
            .all(),
        )
        .map((row) => [
          row.from_status,
          row.to_status,
          row.changed_at,
          row.run_id,
          row.reason,
          row.actor,
        ]),
    ).toEqual([["paused", "failed", 50, "approval", "agent_error", "factory"]]);
  });

  test.each([["invalid"], ["no-checks"]])(
    "turns the failure kind of the run %s into an agent error",
    (id) => {
      expect(runOf(id)).toMatchObject({
        phase: "preparing",
        failure_kind: "agent_error",
      });
    },
  );

  test("leaves the item of a failed run in the failed state", () => {
    expect(statusOf("invalid")).toBe("failed");
  });

  test("keeps the failure that the setup item still has", () => {
    expect(runOf("exists")?.failure_kind).toBe("config_exists");
  });

  test("leaves an ordinary run", () => {
    expect(runOf("ordinary")).toMatchObject({
      phase: "implementing",
      result: "paused",
      pause_reason: "usage_limit",
      paused_at: 70,
    });
  });

  test("leaves the item of an ordinary run", () => {
    expect(statusOf("ordinary")).toBe("paused");
  });

  test("clears the removed values from a canceled run and keeps it canceled", () => {
    expect(runOf("canceled")).toMatchObject({
      phase: "preparing",
      result: "canceled",
      pause_reason: null,
    });
  });

  test("keeps the item of a canceled run canceled", () => {
    expect(statusOf("canceled")).toBe("canceled");
  });

  test("leaves only values that the application reads", () => {
    const rows = repairedRows.parse(
      db
        .query(
          "SELECT id, phase, result, failure_kind, pause_reason, paused_at, resume_requested_at, finished_at FROM runs",
        )
        .all(),
    );

    expect(
      rows.every(
        (row) =>
          isRunPhase(row.phase) &&
          isRunResult(row.result) &&
          (row.failure_kind === null || isFailureKind(row.failure_kind)) &&
          (row.pause_reason === null || isPauseReason(row.pause_reason)),
      ),
    ).toBe(true);
  });
});

describe("0039_repair_ci_exposure_runs", () => {
  const REPAIR_MIGRATION = "0039_repair_ci_exposure_runs.sql";
  const repairedRows = z.array(
    z.object({
      id: z.string(),
      phase: z.string(),
      result: z.string(),
      failure_kind: z.string().nullable(),
      failure_detail: z.string().nullable(),
      pause_reason: z.string().nullable(),
      paused_at: z.number().nullable(),
      resume_at: z.number().nullable(),
      resume_requested_at: z.number().nullable(),
      finished_at: z.number().nullable(),
    }),
  );

  function insertItem(id: string, status: string) {
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES (?, 't', 'feature', '', 0, ?, 0, 0, (SELECT COUNT(*) + 1 FROM work_items))`,
      [id, status],
    );
  }

  // push の直前の確かめが残しうる実行。列は、その確かめが書いた値にする。
  function insertRun(
    id: string,
    fields: {
      result: string;
      pauseReason?: string;
      pausedAt?: number;
      resumeRequestedAt?: number;
    },
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, pause_reason, paused_at, resume_at, resume_requested_at, started_at, finished_at, active_ms, cost_usd)
       VALUES (?, ?, 1, 'acme/web', 'feature/afk-1', 'publishing', 0, ?, ?, ?, NULL, ?, 5, NULL, 0, 0)`,
      [
        id,
        id,
        fields.result,
        fields.pauseReason ?? null,
        fields.pausedAt ?? null,
        fields.resumeRequestedAt ?? null,
      ],
    );
  }

  function runOf(id: string) {
    return repairedRows
      .parse(
        db
          .query(
            "SELECT id, phase, result, failure_kind, failure_detail, pause_reason, paused_at, resume_at, resume_requested_at, finished_at FROM runs",
          )
          .all(),
      )
      .find((row) => row.id === id);
  }

  function statusOf(id: string) {
    return statusRows
      .parse(db.query("SELECT id, status FROM work_items").all())
      .find((row) => row.id === id)?.status;
  }

  beforeEach(() => {
    migrateBefore(REPAIR_MIGRATION);
    insertItem("blocked", "paused");
    insertRun("blocked", {
      result: "paused",
      pauseReason: "ci_exposure",
      pausedAt: 50,
      resumeRequestedAt: 60,
    });
    insertItem("held", "paused");
    insertRun("held", {
      result: "paused",
      pauseReason: "ci_files_changed",
      pausedAt: 70,
    });
    insertItem("usage", "paused");
    insertRun("usage", {
      result: "paused",
      pauseReason: "usage_limit",
      pausedAt: 80,
    });
    insertItem("canceled", "canceled");
    insertRun("canceled", {
      result: "canceled",
      pauseReason: "ci_exposure",
      pausedAt: 90,
    });
    runMigration(REPAIR_MIGRATION);
  });

  test("turns a run that the check stopped into a failed run", () => {
    expect(runOf("blocked")).toEqual({
      id: "blocked",
      phase: "publishing",
      result: "failed",
      failure_kind: "publish_failed",
      failure_detail:
        "the run was stopped by the CI exposure check before the push, which no longer exists",
      pause_reason: null,
      paused_at: null,
      resume_at: null,
      resume_requested_at: null,
      finished_at: 50,
    });
  });

  test("puts the item of the run into the failed state", () => {
    expect(statusOf("blocked")).toBe("failed");
  });

  test("records the change in the history", () => {
    expect(
      historyRows
        .parse(
          db
            .query(
              "SELECT * FROM work_item_status_changes WHERE work_item_id = 'blocked'",
            )
            .all(),
        )
        .map((row) => [
          row.from_status,
          row.to_status,
          row.changed_at,
          row.run_id,
          row.reason,
          row.actor,
        ]),
    ).toEqual([
      ["paused", "failed", 50, "blocked", "publish_failed", "factory"],
    ]);
  });

  test("leaves a run held for its CI files", () => {
    expect(runOf("held")).toMatchObject({
      result: "paused",
      pause_reason: "ci_files_changed",
      paused_at: 70,
    });
  });

  test("leaves the item of a run held for its CI files", () => {
    expect(statusOf("held")).toBe("paused");
  });

  test("leaves a run paused by the usage limit", () => {
    expect(runOf("usage")).toMatchObject({
      result: "paused",
      pause_reason: "usage_limit",
    });
  });

  test("clears the removed reason from a canceled run and keeps it canceled", () => {
    expect(runOf("canceled")).toMatchObject({
      result: "canceled",
      pause_reason: null,
    });
  });

  test("keeps the item of a canceled run canceled", () => {
    expect(statusOf("canceled")).toBe("canceled");
  });

  test("leaves only values that the application reads", () => {
    const rows = repairedRows.parse(
      db
        .query(
          "SELECT id, phase, result, failure_kind, failure_detail, pause_reason, paused_at, resume_at, resume_requested_at, finished_at FROM runs",
        )
        .all(),
    );

    expect(
      rows.every(
        (row) =>
          isRunPhase(row.phase) &&
          isRunResult(row.result) &&
          (row.failure_kind === null || isFailureKind(row.failure_kind)) &&
          (row.pause_reason === null || isPauseReason(row.pause_reason)),
      ),
    ).toBe(true);
  });
});

describe("0040_drop_ci_exposure", () => {
  const sqliteNames = z.array(z.object({ name: z.string() }));

  test("drops the table of the acceptances", () => {
    for (const file of migrationFiles()) runMigration(file);

    expect(
      sqliteNames.parse(
        db
          .query(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'repository_ci_acceptances'",
          )
          .all(),
      ),
    ).toEqual([]);
  });

  test("drops the columns that recorded the CI checks", () => {
    for (const file of migrationFiles()) runMigration(file);

    expect(
      sqliteNames
        .parse(db.query("PRAGMA table_info(repositories)").all())
        .map((column) => column.name),
    ).toEqual([
      "id",
      "product_id",
      "full_name",
      "created_at",
      "github_id",
      "check_result",
      "checked_at",
    ]);
  });

  test("keeps the repositories that had a recorded check", () => {
    migrateBefore("0040_drop_ci_exposure.sql");
    db.run(
      "INSERT INTO products (id, name, created_at, updated_at) VALUES ('p', 'p', 0, 0)",
    );
    db.run(
      `INSERT INTO repositories (id, product_id, full_name, created_at, ci_exposure, ci_checked_at, ci_actions_enabled)
       VALUES ('r', 'p', 'acme/web', 0, '[]', 5, 1)`,
    );

    runMigration("0040_drop_ci_exposure.sql");

    expect(
      sqliteNames.parse(
        db.query("SELECT full_name AS name FROM repositories").all(),
      ),
    ).toEqual([{ name: "acme/web" }]);
  });
});

describe("0041_add_change_requests", () => {
  beforeEach(() => {
    for (const file of migrationFiles()) runMigration(file);
    db.run("PRAGMA foreign_keys = ON");
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
       VALUES ('run-1', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0),
              ('run-2', 'item-a', 2, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0)`,
    );
  });

  function insertRequest(
    id: string,
    columns: { workItemId?: string; originRunId?: string; runId?: string } = {},
  ) {
    db.run(
      `INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id)
       VALUES (?, ?, ?, 0, ?)`,
      [
        id,
        columns.workItemId ?? "item-a",
        columns.originRunId ?? "run-1",
        columns.runId ?? null,
      ],
    );
  }

  test("refuses two requests that started the same run", () => {
    insertRequest("a", { runId: "run-2" });

    expect(() => insertRequest("b", { runId: "run-2" })).toThrow(
      "UNIQUE constraint failed: change_requests.run_id",
    );
  });

  test("refuses a request for a work item that does not exist", () => {
    expect(() => insertRequest("a", { workItemId: "missing" })).toThrow(
      "FOREIGN KEY constraint failed",
    );
  });

  test("refuses a request for a run that does not exist", () => {
    expect(() => insertRequest("a", { originRunId: "missing" })).toThrow(
      "FOREIGN KEY constraint failed",
    );
  });

  test("refuses a request that started a run that does not exist", () => {
    expect(() => insertRequest("a", { runId: "missing" })).toThrow(
      "FOREIGN KEY constraint failed",
    );
  });
});

describe("0042_rename_change_request_content", () => {
  const FILE = "0042_rename_change_request_content.sql";

  test("keeps the text of a request in the renamed column", () => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
       VALUES ('run-1', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0)`,
    );
    db.run(
      `INSERT INTO change_requests (id, work_item_id, origin_run_id, source, findings, requested_at)
       VALUES ('a', 'item-a', 'run-1', 'human', 'Fix it', 0)`,
    );

    runMigration(FILE);

    expect(db.query("SELECT content FROM change_requests").values()).toEqual([
      ["Fix it"],
    ]);
  });
});

describe("0043_add_revision_runs", () => {
  const FILE = "0043_add_revision_runs.sql";

  function insertRun(id: string, attempt: number): void {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
       VALUES (?, 'item-a', ?, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0)`,
      [id, attempt],
    );
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    insertRun("run-1", 1);
    runMigration(FILE);
    db.run("PRAGMA foreign_keys = ON");
  });

  test("leaves the origin and the base of an existing run empty", () => {
    expect(
      db.query("SELECT origin_run_id, base_sha FROM runs").values(),
    ).toEqual([[null, null]]);
  });

  test("lets a revision run point at the run that created the PR", () => {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, origin_run_id, base_sha)
       VALUES ('run-2', 'item-a', 2, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0, 'run-1', 'b')`,
    );

    expect(
      db.query("SELECT origin_run_id FROM runs WHERE id = 'run-2'").values(),
    ).toEqual([["run-1"]]);
  });

  test("refuses an origin run that does not exist", () => {
    expect(() =>
      db.run(
        `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, origin_run_id)
         VALUES ('run-3', 'item-a', 2, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0, 'missing')`,
      ),
    ).toThrow("FOREIGN KEY constraint failed");
  });

  test("indexes the origin run", () => {
    expect(
      db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'runs_origin_run_id_idx'",
        )
        .values(),
    ).toEqual([["runs_origin_run_id_idx"]]);
  });
});

describe("0044_unique_queued_change_request", () => {
  beforeEach(() => {
    for (const file of migrationFiles()) runMigration(file);
    db.run("PRAGMA foreign_keys = ON");
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1),
              ('item-b', 't', 'feature', '', 1, 'todo', 0, 0, 2)`,
    );
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
       VALUES ('run-a', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0),
              ('run-b', 'item-b', 1, 'acme/web', 'feature/afk-2', 'preparing', 0, 'running', 0, 0, 0),
              ('run-a2', 'item-a', 2, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0)`,
    );
  });

  function insertRequest(
    id: string,
    columns: { item?: string; runId?: string; withdrawnAt?: number } = {},
  ) {
    const item = columns.item ?? "item-a";
    db.run(
      `INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id, withdrawn_at)
       VALUES (?, ?, ?, 0, ?, ?)`,
      [
        id,
        item,
        item === "item-a" ? "run-a" : "run-b",
        columns.runId ?? null,
        columns.withdrawnAt ?? null,
      ],
    );
  }

  test("refuses a second queued request of the same work item", () => {
    insertRequest("a");

    expect(() => insertRequest("b")).toThrow(
      "UNIQUE constraint failed: change_requests.work_item_id",
    );
  });

  test("allows a queued request of each work item", () => {
    insertRequest("a");

    expect(() => insertRequest("b", { item: "item-b" })).not.toThrow();
  });

  test("allows a queued request next to one that started a run", () => {
    insertRequest("a", { runId: "run-a2" });

    expect(() => insertRequest("b")).not.toThrow();
  });

  test("allows a queued request next to withdrawn ones", () => {
    insertRequest("a", { withdrawnAt: 1 });
    insertRequest("b", { withdrawnAt: 2 });

    expect(() => insertRequest("c")).not.toThrow();
  });
});

describe("0047_move_change_request_content", () => {
  const FILE = "0047_move_change_request_content.sql";
  const DROP_FILE = "0048_drop_change_request_content_and_source.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
       VALUES ('run-1', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0),
              ('run-2', 'item-a', 2, 'acme/web', 'feature/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0)`,
    );
    db.run(
      `INSERT INTO change_requests (id, work_item_id, origin_run_id, source, content, requested_at, run_id, withdrawn_at)
       VALUES ('req-a', 'item-a', 'run-1', 'human', 'Fix it', 0, 'run-2', NULL),
              ('req-b', 'item-a', 'run-1', 'human', ?, 5, NULL, 9)`,
      ["Then\nthis"],
    );
    runMigration(FILE);
  });

  test("turns the content of each request into one screen entry at position 0", () => {
    expect(
      db
        .query(
          "SELECT change_request_id, position, kind, body FROM change_request_entries ORDER BY change_request_id",
        )
        .values(),
    ).toEqual([
      ["req-a", 0, "screen", "Fix it"],
      ["req-b", 0, "screen", "Then\nthis"],
    ]);
  });

  test("gives the entry an ID that follows from the request", () => {
    expect(
      db.query("SELECT id FROM change_request_entries ORDER BY id").values(),
    ).toEqual([["entry-req-a"], ["entry-req-b"]]);
  });

  test("leaves the github and reply columns empty", () => {
    expect(
      db
        .query(
          "SELECT github_node_id, path, outdated, commented_at, reply_kind, reply_body, replied_at FROM change_request_entries WHERE change_request_id = 'req-a'",
        )
        .values(),
    ).toEqual([[null, null, null, null, null, null, null]]);
  });

  test("keeps the run and the withdrawal of the request", () => {
    runMigration(DROP_FILE);

    expect(
      db
        .query(
          "SELECT id, requested_at, run_id, withdrawn_at FROM change_requests ORDER BY id",
        )
        .values(),
    ).toEqual([
      ["req-a", 0, "run-2", null],
      ["req-b", 5, null, 9],
    ]);
  });

  test("drops the content and the source after the move", () => {
    runMigration(DROP_FILE);

    expect(
      db
        .query(
          "SELECT name FROM pragma_table_info('change_requests') WHERE name IN ('content', 'source')",
        )
        .values(),
    ).toEqual([]);
  });

  test("refuses an entry of a request that does not exist", () => {
    db.run("PRAGMA foreign_keys = ON");

    expect(() =>
      db.run(
        `INSERT INTO change_request_entries (id, change_request_id, position, kind, body)
         VALUES ('e', 'missing', 0, 'screen', 'x')`,
      ),
    ).toThrow("FOREIGN KEY constraint failed");
  });
});

describe("0055_add_run_target_sha", () => {
  const FILE = "0055_add_run_target_sha.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
       VALUES ('run-1', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0)`,
    );
    runMigration(FILE);
  });

  test("leaves the target sha of an existing run empty", () => {
    expect(db.query("SELECT target_sha FROM runs").values()).toEqual([[null]]);
  });
});

describe("0061_add_input_requests", () => {
  const FILE = "0061_add_input_requests.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    for (const id of ["run-1", "run-2"]) {
      db.run(
        `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
         VALUES ('${id}', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0)`,
      );
    }
    runMigration(FILE);
  });

  function insertRequest(id: string, runId: string, extra = ""): void {
    db.run(
      `INSERT INTO input_requests (id, work_item_id, run_id, failure_kind, facts, agent_message_truncated, asked_at${extra === "" ? "" : ", continuation_run_id, closed_at"})
       VALUES ('${id}', 'item-a', '${runId}', 'checks_failed', '{}', 0, 0${extra === "" ? "" : `, ${extra}`})`,
    );
  }

  test("starts with no stops", () => {
    expect(db.query("SELECT count(*) FROM input_requests").values()).toEqual([
      [0],
    ]);
  });

  test("refuses a stop of a work item that does not exist", () => {
    db.run("PRAGMA foreign_keys = ON");

    expect(() =>
      db.run(
        `INSERT INTO input_requests (id, work_item_id, run_id, failure_kind, facts, agent_message_truncated, asked_at)
         VALUES ('input-1', 'missing', 'run-1', 'checks_failed', '{}', 0, 0)`,
      ),
    ).toThrow("FOREIGN KEY constraint failed");
  });

  test("refuses two stops of one run", () => {
    insertRequest("input-1", "run-1", "'run-2', 0");

    expect(() => insertRequest("input-2", "run-1", "NULL, 0")).toThrow(
      "UNIQUE constraint failed: input_requests.run_id",
    );
  });

  test("refuses two open stops of one work item", () => {
    insertRequest("input-1", "run-1");

    expect(() => insertRequest("input-2", "run-2")).toThrow(
      "UNIQUE constraint failed: input_requests.work_item_id",
    );
  });

  test("allows a stop after the open stop was closed", () => {
    insertRequest("input-1", "run-1", "NULL, 5");

    expect(() => insertRequest("input-2", "run-2")).not.toThrow();
  });

  test("allows a stop after the open stop was continued", () => {
    insertRequest("input-1", "run-1", "'run-2', NULL");

    expect(() => insertRequest("input-2", "run-2")).not.toThrow();
  });

  test("leaves the continued run of an existing run empty", () => {
    expect(db.query("SELECT continues_run_id FROM runs").values()).toEqual([
      [null],
      [null],
    ]);
  });

  test("refuses a run that continues a run that does not exist", () => {
    db.run("PRAGMA foreign_keys = ON");

    expect(() =>
      db.run(
        `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, continues_run_id)
         VALUES ('run-3', 'item-a', 2, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0, 'missing')`,
      ),
    ).toThrow("FOREIGN KEY constraint failed");
  });

  test("indexes the run column that refers to another run", () => {
    expect(
      db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'runs_continues_run_id_idx'",
        )
        .values(),
    ).toEqual([["runs_continues_run_id_idx"]]);
  });
});

describe("0063_backfill_issue_added_notice", () => {
  const FILE = "0063_backfill_issue_added_notice.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO github_issues (github_node_id, repository_full_name, repository_github_id, number, url, disposition, decline_reason, decided_at)
       VALUES ('I_added', 'acme/blog', 'R_1', 1, 'https://github.com/acme/blog/issues/1', 'added', NULL, 1000),
              ('I_declined', 'acme/blog', 'R_1', 2, 'https://github.com/acme/blog/issues/2', 'declined', 'label_missing', 2000)`,
    );
    runMigration(FILE);
  });

  test("treats the notice of an Issue added before as settled at the time it was added", () => {
    expect(
      db
        .query(
          "SELECT added_notice_at FROM github_issues WHERE github_node_id = 'I_added'",
        )
        .values(),
    ).toEqual([[1000]]);
  });

  test("leaves the notice of a declined Issue empty", () => {
    expect(
      db
        .query(
          "SELECT added_notice_at FROM github_issues WHERE github_node_id = 'I_declined'",
        )
        .values(),
    ).toEqual([[null]]);
  });
});

describe("0070_remove_post_stops", () => {
  const FILE = "0070_remove_post_stops.sql";
  const replyRows = z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      reason: z.string().nullable(),
    }),
  );

  function insertReply(id: string, state: string, reason: string | null) {
    db.run(
      `INSERT INTO github_posts (id, change_request_id, entry_id, state, reason, attempts, updated_at)
       VALUES (?, 'cr', ?, ?, ?, 1, 0)`,
      [id, id, state, reason],
    );
  }

  function insertReview(id: string, state: string, reason: string | null) {
    db.run(
      `INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at)
       VALUES (?, ?, ?, ?, 1, 0, 1, 0)`,
      [id, id, state, reason],
    );
  }

  function replyOf(id: string) {
    return replyRows
      .parse(db.query("SELECT id, state, reason FROM github_posts").all())
      .find((row) => row.id === id);
  }

  function reviewOf(id: string) {
    return replyRows
      .parse(
        db
          .query("SELECT id, state, reason FROM pull_request_review_posts")
          .all(),
      )
      .find((row) => row.id === id);
  }

  beforeEach(() => {
    migrateBefore(FILE);
    // 状態と理由の列だけを見る。依頼と実行の行は、作らない。
    db.run("PRAGMA foreign_keys = OFF");
    insertReply("frame", "posted_frame_only", "comment_workflow");
    insertReply("held-url", "held", "url");
    insertReply("held-copy", "held", "copied_text");
    insertReply("held-leak", "held", "leak_found");
    insertReply("posted", "posted", null);
    insertReply("skipped", "skipped", "head_changed");
    insertReview("frame", "posted", "comment_workflow");
    insertReview("frame-draft", "posted_draft", "workflow_unreadable");
    insertReview("held-url", "held", "url");
    insertReview("held-path", "held", "local_path");
    insertReview("body-only", "posted", "body_only");
    runMigration(FILE);
  });

  test("turns a reply that wrote only the frame into a posted reply", () => {
    expect(replyOf("frame")).toEqual({
      id: "frame",
      state: "posted",
      reason: null,
    });
  });

  test("keeps a held reply held and clears the reason that no longer exists", () => {
    expect(replyOf("held-url")).toEqual({
      id: "held-url",
      state: "held",
      reason: null,
    });
  });

  test("clears the copied text reason of a held reply", () => {
    expect(replyOf("held-copy")?.reason).toBeNull();
  });

  test("keeps the reason of a reply that is held for another reason", () => {
    expect(replyOf("held-leak")?.reason).toBe("leak_found");
  });

  test("leaves a posted reply and a skipped reply", () => {
    expect([replyOf("posted"), replyOf("skipped")]).toEqual([
      { id: "posted", state: "posted", reason: null },
      { id: "skipped", state: "skipped", reason: "head_changed" },
    ]);
  });

  test("clears the frame reason of a review and keeps it posted", () => {
    expect(reviewOf("frame")).toEqual({
      id: "frame",
      state: "posted",
      reason: null,
    });
  });

  test("clears the frame reason of a draft review and keeps it a draft", () => {
    expect(reviewOf("frame-draft")).toEqual({
      id: "frame-draft",
      state: "posted_draft",
      reason: null,
    });
  });

  test("keeps a held review held and clears the reason that no longer exists", () => {
    expect(reviewOf("held-url")).toEqual({
      id: "held-url",
      state: "held",
      reason: null,
    });
  });

  test("leaves the reasons that still exist", () => {
    expect([
      reviewOf("held-path")?.reason,
      reviewOf("body-only")?.reason,
    ]).toEqual(["local_path", "body_only"]);
  });
});

describe("0071_add_review_finding_handoffs", () => {
  const FILE = "0071_add_review_finding_handoffs.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, paused_ms, pr_number)
       VALUES ('run-1', 'item-a', 1, 'acme/web', 'feature/afk-1', 'preparing', 0, 'running', 0, 0, 0, 0, 7)`,
    );
    db.run(
      `INSERT INTO factory_settings (id, auto_run, time_limit_minutes, budget_usd, usage_threshold_percent, review_backlog_limit)
       VALUES (1, 1, 60, 10, 80, 3)`,
    );
    runMigration(FILE);
  });

  test("leaves the repository ID of an existing run empty", () => {
    expect(db.query("SELECT repository_id FROM runs").values()).toEqual([
      [null],
    ]);
  });

  test("turns the setting of fixing findings on for the settings that were saved before", () => {
    expect(
      db.query("SELECT review_finding_fix FROM factory_settings").values(),
    ).toEqual([[1]]);
  });

  test("indexes the runs by the number of the pull request", () => {
    expect(
      db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'runs_pr_number_idx'",
        )
        .values(),
    ).toEqual([["runs_pr_number_idx"]]);
  });

  test("starts with no decisions", () => {
    expect(db.query("SELECT count(*) FROM review_handoffs").values()).toEqual([
      [0],
    ]);
  });

  test("refuses a decision of a run that does not exist", () => {
    db.run("PRAGMA foreign_keys = ON");

    expect(() =>
      db.run(
        "INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES ('missing', 'handed_off', 1, 0)",
      ),
    ).toThrow("FOREIGN KEY constraint failed");
  });

  test("refuses two decisions of one run", () => {
    db.run(
      "INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES ('run-1', 'handed_off', 1, 0)",
    );

    expect(() =>
      db.run(
        "INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES ('run-1', 'setting_off', 1, 0)",
      ),
    ).toThrow("UNIQUE constraint failed: review_handoffs.run_id");
  });

  test("refuses the same finding of a review twice", () => {
    db.run("PRAGMA foreign_keys = OFF");
    const insert = (entry: string) =>
      db.run(
        `INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, severity, title)
         VALUES ('${entry}', 'run-1', 0, 'abc', 'major', 'Title')`,
      );
    insert("entry-1");

    expect(() => insert("entry-2")).toThrow(
      "UNIQUE constraint failed: review_finding_handoffs.review_run_id, review_finding_handoffs.finding_index",
    );
  });

  test("keeps the findings of a review that was deleted, each with its own empty run", () => {
    db.run("PRAGMA foreign_keys = OFF");
    const insert = (entry: string, index: number) =>
      db.run(
        `INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, severity, title)
         VALUES ('${entry}', NULL, ${index}, 'abc', 'major', 'Title')`,
      );

    expect(() => {
      insert("entry-1", 0);
      insert("entry-2", 0);
    }).not.toThrow();
  });
});

describe("0072_backfill_review_handoffs", () => {
  const FILE = "0072_backfill_review_handoffs.sql";

  function insertRun(
    id: string,
    reviewReport: string | null,
    options: { readonly item?: string; readonly result?: string } = {},
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, finished_at, active_ms, cost_usd, paused_ms, review_report)
       VALUES (?, ?, 1, 'acme/web', 'feature/afk-1', 'reporting', 0, ?, 1000, 2000, 0, 0, 0, ?)`,
      [
        id,
        options.item ?? "item-a",
        options.result ?? "succeeded",
        reviewReport,
      ],
    );
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('review-a', 'r', 'review', '', 0, 'running', 0, 0, 2)`,
    );
    insertRun("run-with-report", "{}");
    insertRun("run-without-report", null);
    insertRun("run-review-running", null, {
      item: "review-a",
      result: "running",
    });
    insertRun("run-review-paused", null, {
      item: "review-a",
      result: "paused",
    });
    insertRun("run-review-failed", null, {
      item: "review-a",
      result: "failed",
    });
    insertRun("run-feature-running", null, { result: "running" });
    runMigration(FILE);
  });

  test("records a review that was finished before as decided", () => {
    expect(
      db
        .query(
          "SELECT run_id, outcome, finding_count, decided_at FROM review_handoffs",
        )
        .values(),
    ).toEqual([
      ["run-with-report", "before_handoff", 0, 2000],
      ["run-review-running", "before_handoff", 0, 2000],
      ["run-review-paused", "before_handoff", 0, 2000],
    ]);
  });

  test("records a review that was not finished when the feature came", () => {
    expect(
      db
        .query(
          "SELECT run_id FROM review_handoffs WHERE run_id IN ('run-review-running', 'run-review-paused') ORDER BY run_id",
        )
        .values(),
    ).toEqual([["run-review-paused"], ["run-review-running"]]);
  });

  test("records nothing for a failed review or a run of another kind", () => {
    expect(
      db
        .query(
          "SELECT count(*) FROM review_handoffs WHERE run_id IN ('run-review-failed', 'run-feature-running')",
        )
        .values(),
    ).toEqual([[0]]);
  });

  test("ignores a run that already has a decision when it runs again", () => {
    runMigration(FILE);

    expect(db.query("SELECT count(*) FROM review_handoffs").values()).toEqual([
      [3],
    ]);
  });

  test("records nothing for a run without a report", () => {
    expect(
      db
        .query(
          "SELECT count(*) FROM review_handoffs WHERE run_id = 'run-without-report'",
        )
        .values(),
    ).toEqual([[0]]);
  });
});

describe("0073_carry_review_findings", () => {
  const FILE = "0073_carry_review_findings.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
  });

  function insert(entry: string) {
    db.run(
      `INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, severity, title)
       VALUES ('${entry}', 'run-1', 0, 'abc', 'major', 'Title')`,
    );
  }

  test("refused the same finding twice before", () => {
    insert("entry-1");

    expect(() => insert("entry-2")).toThrow("UNIQUE constraint failed");
  });

  test("lets a finding stand in two entries, as when a failed run carries it over", () => {
    insert("entry-1");
    runMigration(FILE);

    expect(() => insert("entry-2")).not.toThrow();
  });

  test("keeps the rows that were there", () => {
    insert("entry-1");
    runMigration(FILE);

    expect(
      db.query("SELECT entry_id FROM review_finding_handoffs").values(),
    ).toEqual([["entry-1"]]);
  });

  test("keeps an index on the run and the position", () => {
    runMigration(FILE);

    expect(
      db
        .query(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'review_finding_handoffs_run_finding_idx'",
        )
        .values(),
    ).toEqual([["review_finding_handoffs_run_finding_idx"]]);
  });
});

describe("0076_backfill_fix_rereview", () => {
  const FILE = "0076_backfill_fix_rereview.sql";

  function insertHandoff(runId: string, outcome: string) {
    db.run(
      `INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at)
       VALUES (?, ?, 2, 3000)`,
      [runId, outcome],
    );
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
    insertHandoff("run-handed-off", "handed_off");
    insertHandoff("run-refused", "head_moved");
    runMigration(FILE);
  });

  test("records a hand-off that came before the feature as decided", () => {
    expect(
      db
        .query(
          "SELECT fix_rereview_outcome, fix_rereview_decided_at FROM review_handoffs WHERE run_id = 'run-handed-off'",
        )
        .values(),
    ).toEqual([["before_fix_rereview", 3000]]);
  });

  test("records nothing for a review that handed nothing off", () => {
    expect(
      db
        .query(
          "SELECT fix_rereview_outcome FROM review_handoffs WHERE run_id = 'run-refused'",
        )
        .values(),
    ).toEqual([[null]]);
  });

  test("keeps a decision that was already written when it runs again", () => {
    db.run(
      "UPDATE review_handoffs SET fix_rereview_outcome = 'started' WHERE run_id = 'run-handed-off'",
    );
    runMigration(FILE);

    expect(
      db
        .query(
          "SELECT fix_rereview_outcome FROM review_handoffs WHERE run_id = 'run-handed-off'",
        )
        .values(),
    ).toEqual([["started"]]);
  });
});

describe("0082_map_finding_labels", () => {
  const FILE = "0082_map_finding_labels.sql";

  function insertFinding(entry: string, label: string) {
    db.run(
      `INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title)
       VALUES (?, NULL, 0, 'abc', ?, 'Title')`,
      [entry, label],
    );
  }

  function insertRun(id: string, reviewReport: string | null) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, finished_at, active_ms, cost_usd, paused_ms, review_report)
       VALUES (?, 'item-a', 1, 'acme/web', 'feature/afk-1', 'reporting', 0, 'succeeded', 1000, 2000, 0, 0, 0, ?)`,
      [id, reviewReport],
    );
  }

  function finding(severity: string, title: string) {
    return { path: "a.ts", line: 1, severity, title, body: "Body." };
  }

  function storedReport(runId: string): unknown {
    const row = db
      .query("SELECT review_report FROM runs WHERE id = ?")
      .values(runId);
    return JSON.parse(String(row[0]?.[0]));
  }

  function labelsOf(runId: string): unknown {
    const report = storedReport(runId);
    return z
      .object({ findings: z.array(z.object({ label: z.string() })) })
      .parse(report)
      .findings.map((one) => one.label);
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, created_at, updated_at, number)
       VALUES ('item-a', 't', 'feature', '', 0, 'todo', 0, 0, 1)`,
    );
    insertFinding("entry-critical", "critical");
    insertFinding("entry-major", "major");
    insertFinding("entry-minor", "minor");
    insertRun(
      "run-reviewed",
      JSON.stringify({
        outcome: "reviewed",
        summary: "S",
        findings: [
          finding("minor", "One"),
          finding("critical", "Two"),
          finding("major", "Three"),
        ],
        unverified: ["U"],
      }),
    );
    insertRun("run-empty", JSON.stringify({ summary: "S", findings: [] }));
    insertRun(
      "run-with-a-non-object",
      JSON.stringify({ summary: "S", findings: ["x"] }),
    );
    insertRun(
      "run-mixed",
      JSON.stringify({
        summary: "S",
        findings: [
          finding("major", "Old"),
          { path: "a.ts", line: 1, label: "q", title: "New", body: "Body." },
        ],
      }),
    );
    insertRun("run-not-json", "{");
    insertRun("run-no-findings", JSON.stringify({ summary: "S" }));
    insertRun("run-without-report", null);
    runMigration(FILE);
  });

  test.each([
    ["entry-critical", "must"],
    ["entry-major", "must"],
    ["entry-minor", "nits"],
  ])("writes the label of the handed-off finding %s as %s", (entry, label) => {
    expect(
      db
        .query("SELECT label FROM review_finding_handoffs WHERE entry_id = ?")
        .values(entry),
    ).toEqual([[label]]);
  });

  test("writes the labels of the stored findings in the same order", () => {
    expect(labelsOf("run-reviewed")).toEqual(["nits", "must", "must"]);
  });

  test("keeps the other fields of a stored finding", () => {
    expect(storedReport("run-reviewed")).toMatchObject({
      summary: "S",
      unverified: ["U"],
      findings: [
        { path: "a.ts", line: 1, title: "One", body: "Body." },
        { title: "Two" },
        { title: "Three" },
      ],
    });
  });

  test("leaves no severity in a stored finding", () => {
    expect(JSON.stringify(storedReport("run-reviewed"))).not.toContain(
      "severity",
    );
  });

  test("keeps a report whose findings are not all objects as it is", () => {
    expect(storedReport("run-with-a-non-object")).toEqual({
      summary: "S",
      findings: ["x"],
    });
  });

  test("leaves a finding that has no severity as it is, beside one that has", () => {
    expect(labelsOf("run-mixed")).toEqual(["must", "q"]);
  });

  test("gives the same result when it runs again", () => {
    const once = db
      .query("SELECT id, review_report FROM runs ORDER BY id")
      .values();
    runMigration(FILE);

    expect(
      db.query("SELECT id, review_report FROM runs ORDER BY id").values(),
    ).toEqual(once);
  });

  test("keeps the labels of the stored findings when it runs again", () => {
    runMigration(FILE);

    expect(labelsOf("run-reviewed")).toEqual(["nits", "must", "must"]);
  });

  test("keeps a report without findings as it is", () => {
    expect(storedReport("run-empty")).toEqual({ summary: "S", findings: [] });
  });

  test("keeps a report that has no findings field as it is", () => {
    expect(storedReport("run-no-findings")).toEqual({ summary: "S" });
  });

  test("keeps a value that is not JSON as it is", () => {
    expect(
      db
        .query("SELECT review_report FROM runs WHERE id = 'run-not-json'")
        .values(),
    ).toEqual([["{"]]);
  });

  test("keeps a run without a report empty", () => {
    expect(
      db
        .query("SELECT review_report FROM runs WHERE id = 'run-without-report'")
        .values(),
    ).toEqual([[null]]);
  });
});

describe("0105_backfill_pre_pr_review_forced_reason", () => {
  const FILE = "0105_backfill_pre_pr_review_forced_reason.sql";

  function insertReview(headSha: string, forcedByRisk: number) {
    db.run(
      `INSERT INTO pre_pr_reviews (run_id, head_sha, outcome, cost_usd, active_ms, outside_read_count, forced_by_risk, created_at)
       VALUES ('run-1', ?, 'skipped', 0, 0, 0, ?, 3000)`,
      [headSha, forcedByRisk],
    );
  }

  function forcedReasonOf(headSha: string) {
    return db
      .query("SELECT forced_reason FROM pre_pr_reviews WHERE head_sha = ?")
      .values(headSha);
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
    insertReview("forced", 1);
    insertReview("by-setting", 0);
    runMigration(FILE);
  });

  test("records the risk as the reason of a review that the risk forced", () => {
    expect(forcedReasonOf("forced")).toEqual([["risk"]]);
  });

  test("leaves the reason empty for a review that the setting asked for", () => {
    expect(forcedReasonOf("by-setting")).toEqual([[null]]);
  });
});

describe("0118_work_item_pattern_provenance", () => {
  const FILE = "0118_work_item_pattern_provenance.sql";

  function provenanceOf(id: string) {
    return db
      .query(
        "SELECT pattern_chosen_by, pattern_reason, pattern_judged_at FROM work_items WHERE id = ?",
      )
      .values(id);
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, number, created_at, updated_at)
       VALUES ('item-before', 't', 'feature', '', 0, 'todo', 1, 1000, 1000)`,
    );
    runMigration(FILE);
  });

  test("leaves the chooser, the reason, and the mark of an existing item empty", () => {
    expect(provenanceOf("item-before")).toEqual([[null, null, null]]);
  });
});

describe("0137_fill_reviewed_models", () => {
  const FILE = "0137_fill_reviewed_models.sql";

  function insertLaunch(model: string | null, usedModels: string | null) {
    db.run(
      `INSERT INTO run_launches (run_id, label, initialized_at, model, used_models)
       VALUES ('run-1', 'implementing', 1000, ?, ?)`,
      [model, usedModels],
    );
  }

  function reviewed() {
    return db
      .query("SELECT model FROM reviewed_models ORDER BY model")
      .values();
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
  });

  test("records every model name of the launches once", () => {
    insertLaunch("claude-opus-5-5", '["claude-opus-5-5","claude-haiku-5-5"]');
    insertLaunch("claude-opus-5-5", '["claude-sonnet-5-5"]');
    insertLaunch("claude-fable-5-1", null);

    runMigration(FILE);

    expect(reviewed()).toEqual([
      ["claude-fable-5-1"],
      ["claude-haiku-5-5"],
      ["claude-opus-5-5"],
      ["claude-sonnet-5-5"],
    ]);
  });

  test("records the time in milliseconds", () => {
    insertLaunch("claude-opus-5-5", null);

    runMigration(FILE);

    expect(
      db
        .query(
          "SELECT recorded_at BETWEEN (unixepoch() - 60) * 1000 AND unixepoch() * 1000 FROM reviewed_models",
        )
        .values(),
    ).toEqual([[1]]);
  });

  test("passes over the used models that cannot be read", () => {
    insertLaunch(null, "{");
    insertLaunch(null, "[1, null]");

    runMigration(FILE);

    expect(reviewed()).toEqual([]);
  });
});

describe("0139_mark_items_added_before_routing", () => {
  const FILE = "0139_mark_items_added_before_routing.sql";

  function insertItem(columns: {
    readonly source: string;
    readonly status?: string;
    readonly pattern?: string;
    readonly chosenBy?: string;
    readonly judgedAt?: number;
  }) {
    db.run(
      `INSERT INTO work_items (id, title, kind, description, position, status, number, source, pattern, pattern_chosen_by, pattern_judged_at, created_at, updated_at)
       VALUES ('item', 't', 'feature', '', 0, ?, 1, ?, ?, ?, ?, 1000, 2000)`,
      [
        columns.status ?? "todo",
        columns.source,
        columns.pattern ?? null,
        columns.chosenBy ?? null,
        columns.judgedAt ?? null,
      ],
    );
  }

  function times() {
    return db
      .query("SELECT pattern_judged_at, updated_at FROM work_items")
      .values();
  }

  beforeEach(() => {
    migrateBefore(FILE);
  });

  test.each(["ui", "cli", "mcp"])(
    "marks an item from %s for its present text",
    (source) => {
      insertItem({ source });

      runMigration(FILE);

      expect(times()).toEqual([[2000, 2000]]);
    },
  );

  test.each(["on_hold", "failed", "canceled"])(
    "marks an item that is %s, because it can be waiting again",
    (status) => {
      insertItem({ source: "ui", status });

      runMigration(FILE);

      expect(times()).toEqual([[2000, 2000]]);
    },
  );

  test("moves a mark that was written for an older text", () => {
    insertItem({ source: "ui", judgedAt: 1000 });

    runMigration(FILE);

    expect(times()).toEqual([[2000, 2000]]);
  });

  test.each([
    ["an Issue", { source: "github_issue" }],
    ["an audit", { source: "audit" }],
    ["a human choice", { source: "ui", chosenBy: "human" }],
    ["a pattern", { source: "ui", pattern: "design_first" }],
  ])("leaves an item with %s without a mark", (_case, columns) => {
    insertItem(columns);

    runMigration(FILE);

    expect(times()).toEqual([[null, 2000]]);
  });
});

describe("0179_drop_size_from_risk", () => {
  const FILE = "0179_drop_size_from_risk.sql";

  function insertRun(
    tier: string | null,
    reasons: readonly string[] | null,
    flags: readonly string[] = [],
  ) {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, result, fix_count, active_ms, cost_usd, started_at, risk_tier, risk_reasons, change_summary)
       VALUES ('run', 'item', 1, 'acme/web', 'b', 'publishing', 'succeeded', 0, 0, 0, 1000, ?, ?, ?)`,
      [
        tier,
        reasons === null ? null : JSON.stringify(reasons),
        JSON.stringify({ flags: flags.map((kind) => ({ kind, count: 1 })) }),
      ],
    );
  }

  function risk() {
    const [row] = db.query("SELECT risk_tier, risk_reasons FROM runs").values();
    return row;
  }

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
  });

  test.each([
    [
      "a high risk of the size alone",
      ["high", ["large_change"], []],
      ["low", "[]"],
    ],
    [
      "a high risk of the size alone with changed tests",
      [
        "high",
        ["large_change"],
        ["agent_note", "test_changed", "tooling_config"],
      ],
      ["medium", '["test_changed","tooling_config"]'],
    ],
    [
      "a high risk of the place and the size",
      ["high", ["migrations", "dependencies", "large_change"], ["migrations"]],
      ["high", '["migrations","dependencies"]'],
    ],
    [
      "a medium risk of the size alone",
      ["medium", ["medium_change"], []],
      ["low", "[]"],
    ],
    [
      "a medium risk of changed tests and the size",
      ["medium", ["test_changed", "medium_change"], ["test_changed"]],
      ["medium", '["test_changed"]'],
    ],
    [
      "a risk that has nothing to do with the size",
      ["high", ["ci_files"], ["ci_files", "test_changed"]],
      ["high", '["ci_files"]'],
    ],
    ["a low risk", ["low", [], []], ["low", "[]"]],
    ["a run without a risk", [null, null, []], [null, null]],
  ] as const)(
    "decides %s again without the size",
    (_case, [tier, reasons, flags], expected) => {
      insertRun(tier, reasons, flags);

      runMigration(FILE);

      expect(risk()).toEqual([...expected]);
    },
  );
});

describe("0180_rename_risk_reasons", () => {
  const FILE = "0180_rename_risk_reasons.sql";

  beforeEach(() => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
  });

  test.each([
    ["high_risk", "caution"],
    ["sample", "sample"],
  ])("names the basis %s of an audit %s", (stored, expected) => {
    db.run(
      `INSERT INTO audits (work_item_id, run_id, merge_commit_sha, created_at, basis)
       VALUES ('audit', 'run', 'sha', 1000, ?)`,
      [stored],
    );

    runMigration(FILE);

    expect(db.query("SELECT basis FROM audits").values()).toEqual([[expected]]);
  });

  test.each([
    ["risk", "caution"],
    ["requirements", "requirements"],
    [null, null],
  ])("names the reason %s of a review %s", (stored, expected) => {
    db.run(
      `INSERT INTO pre_pr_reviews (run_id, head_sha, outcome, cost_usd, active_ms, outside_read_count, forced_reason, created_at)
       VALUES ('run', 'head', 'reviewed', 0, 0, 0, ?, 1000)`,
      [stored],
    );

    runMigration(FILE);

    expect(
      db.query("SELECT forced_reason FROM pre_pr_reviews").values(),
    ).toEqual([[expected]]);
  });

  test.each([
    ['["high_risk","many_lines"]', '["caution","many_lines"]'],
    ['["many_lines"]', '["many_lines"]'],
    [null, null],
  ])("names the reasons %s of a requested review %s", (stored, expected) => {
    db.run(
      `INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, result, fix_count, active_ms, cost_usd, started_at, auto_review_reasons)
       VALUES ('run', 'item', 1, 'acme/web', 'b', 'publishing', 'succeeded', 0, 0, 0, 1000, ?)`,
      [stored],
    );

    runMigration(FILE);

    expect(db.query("SELECT auto_review_reasons FROM runs").values()).toEqual([
      [expected],
    ]);
  });
});

describe("0188_allow_problems_without_repository", () => {
  const FILE = "0188_allow_problems_without_repository.sql";

  test("keeps the problems when it rebuilds the table", () => {
    migrateBefore(FILE);
    db.run("PRAGMA foreign_keys = OFF");
    db.run(
      `INSERT INTO scheduled_check_problems (id, repository_id, name, work_item_id, fingerprint, added_at, resolved_at)
       VALUES ('open', 'r', 'audit', 'w', 'f1', 1000, NULL), ('purged', 'r', 'audit', NULL, 'f2', 2000, 3000)`,
    );

    runMigration(FILE);

    expect(
      db
        .query(
          "SELECT id, repository_id, former_product_id, former_github_id, former_full_name, name, work_item_id, fingerprint, added_at, resolved_at FROM scheduled_check_problems ORDER BY id",
        )
        .values(),
    ).toEqual([
      ["open", "r", null, null, null, "audit", "w", "f1", 1000, null],
      ["purged", "r", null, null, null, "audit", null, "f2", 2000, 3000],
    ]);
  });
});

describe("0190_backfill_ci_rerun_problem", () => {
  const FILE = "0190_backfill_ci_rerun_problem.sql";

  test.each([
    ["rerun_refused", "rerun_refused"],
    ["rerun_missing", "rerun_missing"],
    ["rerun_failed", null],
    [null, null],
  ])(
    "fills the problem of a rerun with the reason %s by %s",
    (reason, problem) => {
      migrateBefore(FILE);
      db.run("PRAGMA foreign_keys = OFF");
      db.run(
        `INSERT INTO ci_repairs (id, work_item_id, origin_run_id, head_sha, state, cause, reason, rerun_job_ids, rerun_at, detected_at)
       VALUES ('repair', 'item', 'run', 'head', 'gave_up', 'unrelated', ?, '[11]', 2000, 1000)`,
        [reason],
      );

      runMigration(FILE);

      expect(db.query("SELECT rerun_problem FROM ci_repairs").values()).toEqual(
        [[problem]],
      );
    },
  );
});

describe("0202_settle_accepted_proposals", () => {
  const FILE = "0202_settle_accepted_proposals.sql";

  test("opens the accepted proposals and leaves the others", () => {
    migrateBefore(FILE);
    db.run(
      `INSERT INTO audit_proposals (number, title, stage, treatment, created_at)
       VALUES (1, 'a', 'レビュー', 'accepted', 1000), (2, 'b', 'レビュー', 'open', 1000),
              (3, 'c', 'レビュー', 'dismissed', 1000)`,
    );

    runMigration(FILE);

    expect(
      db
        .query("SELECT number, treatment FROM audit_proposals ORDER BY number")
        .values(),
    ).toEqual([
      [1, "open"],
      [2, "open"],
      [3, "dismissed"],
    ]);
  });
});

describe("0204_date_canceled_work_by_cancel", () => {
  const FILE = "0204_date_canceled_work_by_cancel.sql";
  const DAY_MS = 24 * 60 * 60 * 1000;

  test("dates the kept work by the cancel and leaves the due cleanups", () => {
    migrateBefore(FILE);
    const canceledAt = Date.now() - 20 * DAY_MS;
    db.run(
      `INSERT INTO run_cleanups (run_id, repository, branch, remove_run_folder, due_at)
       VALUES ('kept', 'acme/web', 'feature/afk-1', 0, ?), ('due', 'acme/web', 'feature/afk-2', 0, 1000)`,
      [canceledAt + 30 * DAY_MS],
    );

    runMigration(FILE);

    expect(
      db
        .query(
          "SELECT run_id, after_cancel, due_at FROM run_cleanups ORDER BY run_id",
        )
        .values(),
    ).toEqual([
      ["due", 0, 1000],
      ["kept", 1, canceledAt],
    ]);
  });
});

describe("0195_remake_sandboxes", () => {
  const FILE = "0195_remake_sandboxes.sql";

  // 行は残す。VM を片付ける予定でもあるため。
  test("keeps the record of a sandbox, but no longer as a ready one", () => {
    migrateBefore(FILE);
    db.run(
      "INSERT INTO run_sandboxes (run_id, created_at, prepared_at) VALUES ('run', 1000, 2000)",
    );

    runMigration(FILE);

    expect(
      db.query("SELECT run_id, prepared_at FROM run_sandboxes").values(),
    ).toEqual([["run", null]]);
  });
});
