import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { NewGateRedoRun } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  designRedos,
  runDesigns,
  runs as runsTable,
} from "@/server/infrastructure/db/schema";
import { createSqliteDesignRedoRepository } from "@/server/infrastructure/db/sqlite-design-redo-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const PAUSED_AT = new Date("2026-12-01T01:00:00.000Z");
const REDONE_AT = new Date("2026-12-01T02:00:00.000Z");

const REDO_RUN: NewGateRedoRun = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-2",
  workItemId: "item-1",
  attempt: 2,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: REDONE_AT,
  pattern: "design_first",
  continuesRunId: "run-1",
  startSha: "a".repeat(40),
  defaultBranch: "main",
};

const CHANGE: StatusChange = {
  at: REDONE_AT,
  actor: "human",
  reason: "design_redone",
  runId: "run-2",
};

let db: AppDatabase;

// タスク item-1 を、設計の門で止めた実行 run-1 とともに、一時停止で足す。
beforeEach(() => {
  db = openTestDatabase();
  const items = createSqliteWorkItemRepository(db);
  for (const id of ["item-1", "item-2"]) {
    items.add({
      id,
      source: "ui",
      title: "Title",
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      status: "todo",
      pattern: "design_first",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  }
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: CREATED_AT,
    pattern: "design_first",
  });
  items.setStatus("item-1", "todo", "running", {
    at: CREATED_AT,
    actor: "factory",
    reason: "start",
    runId: "run-1",
  });
  items.setStatus("item-1", "running", "paused", {
    at: PAUSED_AT,
    actor: "factory",
    reason: "design_written",
    runId: "run-1",
    run: {
      result: "paused",
      pauseReason: "design_review",
      pausedAt: PAUSED_AT,
      phase: "designing",
      startSha: "a".repeat(40),
    },
  });
});

afterEach(() => {
  db.$client.close();
});

function redo(
  note = "keep the API",
  entry: "screen" | "phone" | "mcp" = "screen",
) {
  return createSqliteWorkItemRepository(db).redoGate({
    document: "design",
    previousRunId: "run-1",
    pauseReason: "design_review",
    run: REDO_RUN,
    note,
    entry,
    change: CHANGE,
  });
}

describe("redoGate", () => {
  test("tells that it wrote", () => {
    expect(redo()).toBe(true);
  });

  test("ends the run at the gate as canceled, keeping when it stopped", () => {
    redo();

    expect(createSqliteRunRepository(db).findById("run-1")).toEqual(
      expect.objectContaining({
        result: "canceled",
        finishedAt: REDONE_AT,
        pauseReason: null,
        pausedAt: PAUSED_AT,
      }),
    );
  });

  test("adds a paused run that waits to start, on the worktree of the first run", () => {
    redo();

    expect(createSqliteRunRepository(db).findById("run-2")).toEqual(
      expect.objectContaining({
        attempt: 2,
        phase: "designing",
        result: "paused",
        pauseReason: "design_redo",
        pausedAt: REDONE_AT,
        resumeRequestedAt: REDONE_AT,
        continuesRunId: "run-1",
        startSha: "a".repeat(40),
        defaultBranch: "main",
        branch: "feature/afk-1",
        originRunId: null,
        sessionId: null,
        costUsd: 0,
        activeMs: 0,
        fixCount: 0,
        pausedMs: 0,
      }),
    );
  });

  test("keeps the item paused", () => {
    redo();

    expect(createSqliteWorkItemRepository(db).findById("item-1")?.status).toBe(
      "paused",
    );
  });

  test("adds a row to the history with the new run", () => {
    redo();

    expect(
      createSqliteWorkItemRepository(db).lastStatusChange("item-1"),
    ).toEqual({
      from: "paused",
      to: "paused",
      reason: "design_redone",
      entry: null,
      runId: "run-2",
    });
  });

  test("keeps the note and the previous run", () => {
    redo("keep the API");

    expect(createSqliteDesignRedoRepository(db).findByRun("run-2")).toEqual({
      runId: "run-2",
      previousRunId: "run-1",
      note: "keep the API",
      entry: "screen",
      createdAt: REDONE_AT,
    });
  });

  test("writes nothing when the item is not paused", () => {
    createSqliteWorkItemRepository(db).setStatus(
      "item-1",
      "paused",
      "running",
      { at: REDONE_AT, actor: "human", reason: "resume", runId: null },
    );

    expect([redo(), createSqliteRunRepository(db).findById("run-2")]).toEqual([
      false,
      undefined,
    ]);
  });

  test("writes nothing when the run did not stop at the gate", () => {
    db.update(runsTable)
      .set({ pauseReason: "user" })
      .where(eq(runsTable.id, "run-1"))
      .run();

    expect([redo(), createSqliteRunRepository(db).findById("run-2")]).toEqual([
      false,
      undefined,
    ]);
  });

  test("writes nothing when the run already asks to resume", () => {
    db.update(runsTable)
      .set({ resumeRequestedAt: PAUSED_AT })
      .where(eq(runsTable.id, "run-1"))
      .run();

    expect([redo(), createSqliteRunRepository(db).findById("run-2")]).toEqual([
      false,
      undefined,
    ]);
  });

  test("writes nothing when a person already approved the design", () => {
    createSqliteRunDesignRepository(db).record({
      runId: "run-1",
      summary: "S",
      approach: "A",
      files: [],
      openQuestions: [],
      costUsd: 0,
      activeMs: 0,
      createdAt: PAUSED_AT,
    });
    db.update(runDesigns)
      .set({ approvedAt: PAUSED_AT, approvedDigest: "d".repeat(64) })
      .where(eq(runDesigns.runId, "run-1"))
      .run();

    expect([redo(), createSqliteRunRepository(db).findById("run-2")]).toEqual([
      false,
      undefined,
    ]);
  });

  test("writes nothing for a run of another item", () => {
    expect(
      createSqliteWorkItemRepository(db).redoGate({
        document: "design",
        previousRunId: "run-1",
        pauseReason: "design_review",
        run: { ...REDO_RUN, workItemId: "item-2" },
        note: "x",
        entry: "screen",
        change: CHANGE,
      }),
    ).toBe(false);
  });

  test("redoes the design of a run only once", () => {
    redo();

    expect(redo("again")).toBe(false);
  });
});

describe("createSqliteDesignRedoRepository", () => {
  test("keeps the entry that the note came from", () => {
    redo("keep the API", "mcp");

    const repository = createSqliteDesignRedoRepository(db);
    expect([...repository.listByWorkItem("item-1").values()]).toEqual([
      expect.objectContaining({ entry: "mcp" }),
    ]);
  });

  test("finds nothing for a run that does not redo a design", () => {
    expect(createSqliteDesignRedoRepository(db).findByRun("run-1")).toBe(
      undefined,
    );
  });

  test("lists the redos of an item by the run that redoes", () => {
    redo();

    expect([
      ...createSqliteDesignRedoRepository(db).listByWorkItem("item-1").keys(),
    ]).toEqual(["run-2"]);
  });

  test("lists nothing for an item without redos", () => {
    redo();

    expect(
      createSqliteDesignRedoRepository(db).listByWorkItem("item-2").size,
    ).toBe(0);
  });

  test("lists the redos of the flow, oldest first", () => {
    redo("first");
    const repository = createSqliteDesignRedoRepository(db);

    expect(repository.listInFlow("run-1").map((item) => item.note)).toEqual([
      "first",
    ]);
  });

  test("lists two redos of a flow in the order they were asked", () => {
    redo("first");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-3",
      workItemId: "item-1",
      attempt: 3,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: REDONE_AT,
    });
    db.update(runsTable)
      .set({ continuesRunId: "run-1" })
      .where(eq(runsTable.id, "run-3"))
      .run();
    db.insert(designRedos)
      .values({
        runId: "run-3",
        previousRunId: "run-2",
        note: "second",
        entry: null,
        createdAt: new Date(REDONE_AT.getTime() + 1000),
      })
      .run();

    expect(
      createSqliteDesignRedoRepository(db)
        .listInFlow("run-1")
        .map((item) => item.note),
    ).toEqual(["first", "second"]);
  });

  test("lists the redos in the order of the runs even when the clock stepped back", () => {
    redo("first");
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-3",
      workItemId: "item-1",
      attempt: 3,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: REDONE_AT,
    });
    db.update(runsTable)
      .set({ continuesRunId: "run-1" })
      .where(eq(runsTable.id, "run-3"))
      .run();
    db.insert(designRedos)
      .values({
        runId: "run-3",
        previousRunId: "run-2",
        note: "second",
        entry: null,
        createdAt: new Date(REDONE_AT.getTime() - 60_000),
      })
      .run();

    expect(
      createSqliteDesignRedoRepository(db)
        .listInFlow("run-1")
        .map((item) => [item.note, item.attempt]),
    ).toEqual([
      ["first", 2],
      ["second", 3],
    ]);
  });

  test("lists nothing for a flow without redos", () => {
    redo();

    expect(createSqliteDesignRedoRepository(db).listInFlow("run-2")).toEqual(
      [],
    );
  });

  test("counts the redos of the flow of the first run", () => {
    redo();

    expect(createSqliteDesignRedoRepository(db).countInFlow("run-1")).toBe(1);
  });

  test("counts nothing for a flow without redos", () => {
    redo();

    expect(createSqliteDesignRedoRepository(db).countInFlow("run-2")).toBe(0);
  });
});

describe("findLatestOfFlow", () => {
  function design(runId: string, summary: string, at: Date) {
    createSqliteRunDesignRepository(db).record({
      runId,
      summary,
      approach: "Approach",
      files: [],
      openQuestions: [],
      costUsd: 0.5,
      activeMs: 1000,
      createdAt: at,
    });
  }

  test("finds the design of the first run when no one redid it", () => {
    design("run-1", "First", PAUSED_AT);

    expect(
      createSqliteRunDesignRepository(db).findLatestOfFlow("run-1")?.summary,
    ).toBe("First");
  });

  test("finds the design that the redo wrote, not the first one", () => {
    design("run-1", "First", PAUSED_AT);
    redo();
    design("run-2", "Second", new Date("2026-12-01T03:00:00.000Z"));

    expect(
      createSqliteRunDesignRepository(db).findLatestOfFlow("run-1")?.summary,
    ).toBe("Second");
  });

  test("finds the document of the later run even when the clock stepped back", () => {
    design("run-1", "First", new Date("2026-12-01T05:00:00.000Z"));
    redo();
    design("run-2", "Second", new Date("2026-12-01T03:00:00.000Z"));

    expect(
      createSqliteRunDesignRepository(db).findLatestOfFlow("run-1")?.summary,
    ).toBe("Second");
  });

  test("tells the attempt of the run that wrote the document", () => {
    design("run-1", "First", PAUSED_AT);
    redo();
    design("run-2", "Second", new Date("2026-12-01T03:00:00.000Z"));

    expect(
      createSqliteRunDesignRepository(db).findLatestOfFlow("run-1")?.attempt,
    ).toBe(2);
  });

  test("finds nothing for a flow without a design", () => {
    expect(
      createSqliteRunDesignRepository(db).findLatestOfFlow("run-1"),
    ).toBeUndefined();
  });

  test("does not take the design of another flow", () => {
    design("run-1", "First", PAUSED_AT);

    expect(
      createSqliteRunDesignRepository(db).findLatestOfFlow("run-2"),
    ).toBeUndefined();
  });

  test("does not fall back to the first design when the newest row cannot be read", () => {
    design("run-1", "First", PAUSED_AT);
    redo();
    design("run-2", "Second", new Date("2026-12-01T03:00:00.000Z"));
    db.run(
      sql`UPDATE run_designs SET design = 'not json' WHERE run_id = 'run-2'`,
    );
    const error = spyOn(console, "error").mockImplementation(() => undefined);

    try {
      expect(
        createSqliteRunDesignRepository(db).findLatestOfFlow("run-1"),
      ).toBeUndefined();
    } finally {
      error.mockRestore();
    }
  });
});
