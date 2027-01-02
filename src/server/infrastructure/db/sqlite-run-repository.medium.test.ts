import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  NewRun,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { RUN_PLACE_KINDS } from "@/server/domain/run-place";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  runLaunches,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const STARTED_AT = new Date("2026-12-01T09:00:00.123Z");
const FINISHED_AT = new Date("2026-12-01T09:30:00.456Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 外部キーの先のタスクを足す。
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
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    repositoryId: null,
    branch: "feature/afk-1",
    startedAt: STARTED_AT,
    ...overrides,
  };
}

// 成功して PR を付けた実行を作る。
function addSucceededRun(id: string, workItemId: string) {
  const repository = createSqliteRunRepository(db);
  repository.add(newRun(id, { workItemId }));
  repository.update(id, {
    result: "succeeded",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
  });
}

describe("createSqliteRunRepository", () => {
  test("reads back the extension repository the run was added with", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(newRun("run-1", { extensionRepository: "acme/kit" }));

    expect(repository.findById("run-1")?.extensionRepository).toBe("acme/kit");
  });

  test("reads back the commit of the extension repository the run was added with", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(
      newRun("run-1", {
        extensionRepository: "acme/kit",
        extensionSha: "e".repeat(40),
      }),
    );

    expect(repository.findById("run-1")?.extensionSha).toBe("e".repeat(40));
  });

  test("reads back the pattern the run was added with", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(newRun("run-1", { pattern: "design_first" }));

    expect(repository.findById("run-1")?.pattern).toBe("design_first");
  });

  test("reads a run added without a pattern as one with no record", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")?.pattern).toBeNull();
  });

  test.each(RUN_PLACE_KINDS)("reads back the place %s", (placeKind) => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { placeKind });

    expect(repository.findById("run-1")?.placeKind).toBe(placeKind);
  });

  test("reads back the commit signature that a run was added with", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(newRun("run-1", { commitSignature: "By: A\n\nBy: B" }));

    expect(repository.findById("run-1")?.commitSignature).toBe(
      "By: A\n\nBy: B",
    );
  });

  test("keeps the recording choice of a run when the item changes its own", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1", { recording: true }));

    db.run(sql`UPDATE work_items SET recording = 0`);

    expect(repository.findById("run-1")?.recording).toBe(true);
  });

  test("reads back an added run with the initial values", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")).toEqual({
      ...newRun("run-1"),
      startSha: null,
      phase: "preparing",
      fixCount: 0,
      result: "running",
      failureKind: null,
      limitStop: null,
      fixStageSpent: null,
      failureDetail: null,
      failedCheck: null,
      finishedAt: null,
      activeMs: 0,
      costUsd: 0,
      sessionId: null,
      prNumber: null,
      prUrl: null,
      extensions: null,
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
      pausedMs: 0,
      defaultBranch: null,
      heldSha: null,
      heldAt: null,
      pushAllowedSha: null,
      pushAllowedAt: null,
      pushAllowedEntry: null,
      closeReason: null,
      closeEntry: null,
      humanCommitCount: null,
      originRunId: null,
      pattern: null,
      commitSignature: null,
      recording: false,
      continuesRunId: null,
      baseSha: null,
      pushedSha: null,
      report: null,
      reportUnreadable: false,
      reviewReport: null,
      reviewReportUnreadable: false,
      changeSummary: null,
      autoReviewReasons: null,
      targetSha: null,
      conflictHeadSha: null,
      placeKind: null,
    });
  });

  test("reads back the run whose worktree a run continues on", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));

    repository.update("run-2", { continuesRunId: "run-1" });

    expect(repository.findById("run-2")?.continuesRunId).toBe("run-1");
  });

  test("returns undefined for a missing run", () => {
    const repository = createSqliteRunRepository(db);

    expect(repository.findById("missing")).toBeUndefined();
  });

  test("finds the run whose result is running", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { result: "failed" });
    repository.add(newRun("run-2", { attempt: 2 }));

    expect(repository.findRunning()?.id).toBe("run-2");
  });

  test("lists every running run from the oldest", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(
      newRun("run-2", { workItemId: "item-b", startedAt: FINISHED_AT }),
    );
    repository.add(newRun("run-1"));
    repository.add(newRun("run-3", { attempt: 2 }));
    repository.update("run-3", { result: "failed" });

    expect(repository.listRunning().map((run) => run.id)).toEqual([
      "run-1",
      "run-2",
    ]);
  });

  test("finds the oldest running run when several are running", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(
      newRun("run-1", { workItemId: "item-b", startedAt: FINISHED_AT }),
    );
    repository.add(newRun("run-2"));

    expect(repository.findRunning()?.id).toBe("run-2");
  });

  test("breaks a tie of the start time by the ID when finding the running run", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-b", { workItemId: "item-b" }));
    repository.add(newRun("run-a"));

    expect(repository.findRunning()?.id).toBe("run-a");
  });

  test("returns undefined when no run is running", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { result: "succeeded" });

    expect(repository.findRunning()).toBeUndefined();
  });

  test("lists the runs of a work item from the newest", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("old", { startedAt: new Date(1000) }));
    repository.add(newRun("new", { startedAt: new Date(3000) }));
    repository.add(newRun("middle", { startedAt: new Date(2000) }));
    repository.add(newRun("other", { workItemId: "item-b" }));

    expect(repository.listByWorkItem("item-a").map((run) => run.id)).toEqual([
      "new",
      "middle",
      "old",
    ]);
  });

  test("puts the larger attempt first when the start time is the same", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("first", { attempt: 1 }));
    repository.add(newRun("second", { attempt: 2 }));

    expect(repository.listByWorkItem("item-a").map((run) => run.id)).toEqual([
      "second",
      "first",
    ]);
  });

  test("counts the runs of a work item", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.add(newRun("run-3", { workItemId: "item-b" }));

    expect(repository.countByWorkItem("item-a")).toBe(2);
  });

  test.each<[string, Partial<NewRun>, boolean]>([
    ["the same repository and branch", {}, true],
    ["another branch", { branch: "feature/afk-2" }, false],
    ["another repository", { repository: "acme/api" }, false],
  ])(
    "tells whether another run uses the branch (%s)",
    (_case, other, expected) => {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2, ...other }));

      expect(
        repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
      ).toBe(expected);
    },
  );

  test("does not count the revision runs of the run as other runs on the branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.update("run-2", { originRunId: "run-1" });

    expect(
      repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
    ).toBe(false);
  });

  test("does not count the runs that continue on the worktree of the run as other runs on the branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.update("run-2", { continuesRunId: "run-1" });

    expect(
      repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
    ).toBe(false);
  });

  test("does not count the revision runs of a continuation run as other runs on the branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.add(newRun("run-3", { attempt: 3 }));
    repository.update("run-2", { continuesRunId: "run-1" });
    repository.update("run-3", {
      originRunId: "run-2",
      continuesRunId: "run-1",
    });

    expect(
      repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
    ).toBe(false);
  });

  test("counts a revision run of another run as another run on the branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.add(newRun("run-3", { attempt: 3 }));
    repository.update("run-3", { originRunId: "run-2" });

    expect(
      repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
    ).toBe(true);
  });

  test("does not count the run itself as another run on the branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(
      repository.hasOtherOnBranch("run-1", "acme/web", "feature/afk-1"),
    ).toBe(false);
  });

  test("lists the run with the largest attempt of each work item", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1", { attempt: 1 }));
    repository.add(newRun("a-2", { attempt: 2 }));
    repository.add(newRun("b-1", { workItemId: "item-b" }));

    const latest = repository.listLatest(["item-a", "item-b"]);

    expect(
      [...latest].map(([workItemId, run]) => [workItemId, run.id]),
    ).toEqual([
      ["item-a", "a-2"],
      ["item-b", "b-1"],
    ]);
  });

  test("leaves out a work item without a run when listing the latest runs", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1"));

    expect(repository.listLatest(["item-a", "item-b"]).has("item-b")).toBe(
      false,
    );
  });

  test("leaves out a work item that was not asked for when listing the latest runs", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1"));
    repository.add(newRun("b-1", { workItemId: "item-b" }));

    expect([...repository.listLatest(["item-a"]).keys()]).toEqual(["item-a"]);
  });

  test("returns an empty map when no run exists", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);

    expect(repository.listLatest(["item-a"]).size).toBe(0);
  });

  test("returns an empty map when no work item is asked for", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("a-1"));

    expect(repository.listLatest([]).size).toBe(0);
  });

  test("reads back the limit that stopped a stage and what the fix used", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    const limitStop = {
      stage: "design",
      limit: "budget",
      owner: "stage",
    } as const;
    const fixStageSpent = { costUsd: 1.5, activeMs: 2000 };

    repository.update("run-1", { limitStop, fixStageSpent });

    expect(repository.findById("run-1")).toMatchObject({
      limitStop,
      fixStageSpent,
    });
  });

  test("clears the limit and the use of the fix with null", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", {
      limitStop: { stage: "design", limit: "time", owner: "run" },
      fixStageSpent: { costUsd: 1, activeMs: 1 },
    });

    repository.update("run-1", { limitStop: null, fixStageSpent: null });

    expect(
      db.values(sql`SELECT limit_stop, fix_stage_spent FROM runs`),
    ).toEqual([[null, null]]);
  });

  test("reads values that it does not know as none, and still reads the run", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(
      sql`UPDATE runs SET limit_stop = '{"stage":"mockup"}', fix_stage_spent = '{"costUsd":-1,"activeMs":0}'`,
    );

    expect(repository.findById("run-1")).toMatchObject({
      limitStop: null,
      fixStageSpent: null,
    });
  });

  test("changes only the columns that are given", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {
      phase: "verifying",
      fixCount: 2,
      costUsd: 1.25,
      finishedAt: FINISHED_AT,
    });

    expect(repository.findById("run-1")).toEqual({
      ...newRun("run-1"),
      startSha: null,
      phase: "verifying",
      fixCount: 2,
      result: "running",
      failureKind: null,
      limitStop: null,
      fixStageSpent: null,
      failureDetail: null,
      failedCheck: null,
      finishedAt: FINISHED_AT,
      activeMs: 0,
      costUsd: 1.25,
      sessionId: null,
      prNumber: null,
      prUrl: null,
      extensions: null,
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
      pausedMs: 0,
      defaultBranch: null,
      heldSha: null,
      heldAt: null,
      pushAllowedSha: null,
      pushAllowedAt: null,
      pushAllowedEntry: null,
      closeReason: null,
      closeEntry: null,
      humanCommitCount: null,
      originRunId: null,
      pattern: null,
      commitSignature: null,
      recording: false,
      continuesRunId: null,
      baseSha: null,
      pushedSha: null,
      report: null,
      reportUnreadable: false,
      reviewReport: null,
      reviewReportUnreadable: false,
      changeSummary: null,
      autoReviewReasons: null,
      targetSha: null,
      conflictHeadSha: null,
      placeKind: null,
    });
  });

  test("writes the failure and the extensions as given", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {
      result: "failed",
      failureKind: "checks_failed",
      failureDetail: "bun test failed",
      extensions: '{"a":1}',
    });

    expect(repository.findById("run-1")).toMatchObject({
      result: "failed",
      failureKind: "checks_failed",
      failureDetail: "bun test failed",
      extensions: '{"a":1}',
    });
  });

  test("writes the name of the failed check and clears it again", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.update("run-1", { failedCheck: "lint" });

    repository.update("run-1", { failedCheck: null });

    expect(repository.findById("run-1")?.failedCheck).toBeNull();
  });

  test("reads back the name of the failed check", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { failedCheck: "lint" });

    expect(repository.findById("run-1")?.failedCheck).toBe("lint");
  });

  test("reads back the record of a held push", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    const hold = {
      heldSha: "a".repeat(40),
      heldAt: STARTED_AT,
      pushAllowedSha: "a".repeat(40),
      pushAllowedAt: FINISHED_AT,
    };

    repository.update("run-1", hold);

    const run = repository.findById("run-1");
    expect({
      heldSha: run?.heldSha,
      heldAt: run?.heldAt,
      pushAllowedSha: run?.pushAllowedSha,
      pushAllowedAt: run?.pushAllowedAt,
    }).toEqual(hold);
  });

  test("reads back the close reason and the human commit count", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { closeReason: "too_big", humanCommitCount: 2 });

    const run = repository.findById("run-1");
    expect({
      closeReason: run?.closeReason,
      humanCommitCount: run?.humanCommitCount,
    }).toEqual({ closeReason: "too_big", humanCommitCount: 2 });
  });

  test.each<[string, string, DecisionEntry | null]>([
    ["the entry that closed the pull request", "mcp", "mcp"],
    ["an unknown entry as none", "carrier_pigeon", null],
  ])("reads back %s", (_case, stored, read) => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    db.run(sql`UPDATE runs SET close_entry = ${stored} WHERE id = 'run-1'`);

    expect(repository.findById("run-1")?.closeEntry ?? null).toBe(read);
  });

  test.each<[string, string, DecisionEntry | null]>([
    ["the entry that approved the push", "mcp", "mcp"],
    ["an entry that this version does not know", "fax", null],
  ])("reads back %s", (_case, stored, read) => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    db.run(
      sql`UPDATE runs SET push_allowed_entry = ${stored} WHERE id = 'run-1'`,
    );

    expect(repository.findById("run-1")?.pushAllowedEntry ?? null).toBe(read);
  });

  test("reports that an update changed a run", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.update("run-1", { phase: "verifying" })).toBe(true);
  });

  test("reports that an update found no run with the ID", () => {
    const repository = createSqliteRunRepository(db);

    expect(repository.update("missing", { phase: "verifying" })).toBe(false);
  });

  test.each([
    ["an existing run", "run-1", true],
    ["a missing run", "missing", false],
  ])(
    "reports whether a run exists for an update with no columns (%s)",
    (_case, id, exists) => {
      addWorkItem("item-a");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));

      expect(repository.update(id, {})).toBe(exists);
    },
  );

  test("changes nothing for an update with no columns", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", {});

    expect(repository.findById("run-1")?.phase).toBe("preparing");
  });

  test("lists the runs in review from the newest start, breaking a tie by the ID", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addWorkItem("item-c", "in_review");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-b", "item-b");
    addSucceededRun("run-a", "item-a");
    repository.add(
      newRun("run-c", { workItemId: "item-c", startedAt: FINISHED_AT }),
    );
    repository.update("run-c", {
      result: "succeeded",
      prNumber: 9,
      prUrl: "https://github.com/acme/web/pull/9",
    });

    expect(repository.listInReview().map((run) => run.id)).toEqual([
      "run-c",
      "run-a",
      "run-b",
    ]);
  });

  test("lists the succeeded runs that have a pull request and a work item in review", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addWorkItem("item-c", "done");
    addWorkItem("item-d", "in_review");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("in-review", "item-a");
    // 成功だが PR がない。
    repository.add(newRun("no-pr", { workItemId: "item-b" }));
    repository.update("no-pr", { result: "succeeded" });
    // タスクが確認待ちでない。
    addSucceededRun("done", "item-c");
    // PR があっても失敗した実行。
    repository.add(newRun("failed", { workItemId: "item-d" }));
    repository.update("failed", {
      result: "failed",
      prNumber: 8,
      prUrl: "https://github.com/acme/web/pull/8",
    });

    expect(repository.listInReview().map((run) => run.id)).toEqual([
      "in-review",
    ]);
  });

  test("leaves the revision runs out of the runs in review", () => {
    addWorkItem("item-a", "in_review");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    addSucceededRun("run-2", "item-a");
    repository.update("run-2", {
      originRunId: "run-1",
      baseSha: "b".repeat(40),
    });

    expect(repository.listInReview().map((run) => run.id)).toEqual(["run-1"]);
  });

  test("reads back the origin and the base of a revision run", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));

    repository.update("run-2", {
      originRunId: "run-1",
      baseSha: "b".repeat(40),
    });

    expect(repository.findById("run-2")).toMatchObject({
      originRunId: "run-1",
      baseSha: "b".repeat(40),
    });
  });

  test("reads back the tip of the default branch recorded on a revision run", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { targetSha: "e".repeat(40) });

    expect(repository.findById("run-1")?.targetSha).toBe("e".repeat(40));
  });

  test("reads back the head of the pull request before the merge of a conflict resolution", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { conflictHeadSha: "c".repeat(40) });

    expect(repository.findById("run-1")?.conflictHeadSha).toBe("c".repeat(40));
  });

  test("starts a run without the head of a conflict resolution", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")?.conflictHeadSha).toBeNull();
  });

  test("tells the kind of the work item of a run in review", () => {
    addWorkItem("item-a", "in_review");
    createSqliteWorkItemRepository(db).update("item-a", {
      title: "Title of item-a",
      kind: "setup",
      description: "",
      productId: null,
      repository: null,
      causedBy: null,
      pattern: null,
      patternChosenBy: null,
      patternReason: null,
      patternHardToUndo: null,
      patternJudgedAt: null,
      startAfter: null,
      recording: false,
      updatedAt: STARTED_AT,
    });
    addSucceededRun("run-1", "item-a");

    expect(
      createSqliteRunRepository(db)
        .listInReview()
        .map((run) => run.workItemKind),
    ).toEqual(["setup"]);
  });

  test("throws for a run in review whose work item has an invalid kind", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    db.run(sql`UPDATE work_items SET kind = 'unknown'`);

    expect(() => createSqliteRunRepository(db).listInReview()).toThrow(
      "Invalid work item row item-a: kind invalid_value",
    );
  });

  test.each([
    ["phase", "phase", "unknown"],
    ["result", "result", "unknown"],
    ["failure_kind", "failureKind", "unknown"],
    ["close_reason", "closeReason", "unknown"],
    ["pattern", "pattern", "unknown"],
    ["place_kind", "placeKind", "unknown"],
  ])("throws for a row with an invalid %s", (column, field, value) => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET ${sql.identifier(column)} = ${value}`);

    // 文字列を渡すと部分一致になり、壊れていない列まで並んでも通る。文の全体を比べる。
    expect(() => repository.findById("run-1")).toThrow(
      new Error(`Invalid run row run-1: ${field} invalid_value`),
    );
  });
});

describe("listRecentlyFinished", () => {
  // 終わった時刻を付けて、失敗で終えた実行を足す。
  function addFinishedRun(id: string, finishedAt: Date | null) {
    const repository = createSqliteRunRepository(db);
    repository.add(newRun(id));
    repository.update(id, { result: "failed", finishedAt });
  }

  test("lists the runs from the newest finish", () => {
    addWorkItem("item-a");
    addFinishedRun("old", new Date(1000));
    addFinishedRun("new", new Date(3000));
    addFinishedRun("middle", new Date(2000));
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(3).map((run) => run.id)).toEqual([
      "new",
      "middle",
      "old",
    ]);
  });

  test("returns only as many runs as asked for", () => {
    addWorkItem("item-a");
    addFinishedRun("old", new Date(1000));
    addFinishedRun("new", new Date(3000));
    addFinishedRun("middle", new Date(2000));
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2).map((run) => run.id)).toEqual([
      "new",
      "middle",
    ]);
  });

  test("breaks a tie of the finish time by the larger ID", () => {
    addWorkItem("item-a");
    addFinishedRun("run-a", new Date(1000));
    addFinishedRun("run-b", new Date(1000));
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2).map((run) => run.id)).toEqual([
      "run-b",
      "run-a",
    ]);
  });

  test("leaves out the runs that have not finished", () => {
    addWorkItem("item-a");
    addFinishedRun("done", new Date(1000));
    addFinishedRun("paused", null);
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2).map((run) => run.id)).toEqual([
      "done",
    ]);
  });

  test("returns no run when none has finished", () => {
    const repository = createSqliteRunRepository(db);

    expect(repository.listRecentlyFinished(2)).toEqual([]);
  });

  test("includes the runs that continue on the worktree of an earlier run", () => {
    addWorkItem("item-a");
    addFinishedRun("run-1", new Date(1000));
    addFinishedRun("run-2", new Date(2000));
    createSqliteRunRepository(db).update("run-2", { continuesRunId: "run-1" });

    expect(
      createSqliteRunRepository(db)
        .listRecentlyFinished(2)
        .map((run) => run.id),
    ).toEqual(["run-2", "run-1"]);
  });

  test("leaves out the revision runs", () => {
    addWorkItem("item-a");
    addFinishedRun("run-1", new Date(1000));
    addRevisionRun("run-2", "item-a", "run-1");
    createSqliteRunRepository(db).update("run-2", {
      result: "failed",
      finishedAt: new Date(2000),
    });

    expect(
      createSqliteRunRepository(db)
        .listRecentlyFinished(2)
        .map((run) => run.id),
    ).toEqual(["run-1"]);
  });
});

// 修正の実行を足す。PR を作った実行 `origin` を指す。
function addRevisionRun(
  id: string,
  workItemId: string,
  origin: string,
  overrides: Partial<NewRun> = {},
) {
  const repository = createSqliteRunRepository(db);
  repository.add(newRun(id, { workItemId, attempt: 2, ...overrides }));
  repository.update(id, { originRunId: origin, baseSha: "b".repeat(40) });
}

describe("listRevising", () => {
  test("lists the running and paused revision runs of an item that is running or paused, oldest first", () => {
    addWorkItem("item-a", "running");
    addWorkItem("item-b", "paused");
    addSucceededRun("run-1", "item-a");
    addSucceededRun("run-3", "item-b");
    addRevisionRun("run-4", "item-b", "run-3", {
      startedAt: FINISHED_AT,
    });
    createSqliteRunRepository(db).update("run-4", { result: "paused" });
    addRevisionRun("run-2", "item-a", "run-1");
    const repository = createSqliteRunRepository(db);

    expect(repository.listRevising().map((run) => run.id)).toEqual([
      "run-2",
      "run-4",
    ]);
  });

  test("tells the kind of the work item", () => {
    addWorkItem("item-a", "running");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");

    expect(
      createSqliteRunRepository(db)
        .listRevising()
        .map((run) => run.workItemKind),
    ).toEqual(["feature"]);
  });

  test("leaves out a revision run that has ended", () => {
    addWorkItem("item-a", "running");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");
    createSqliteRunRepository(db).update("run-2", { result: "canceled" });

    expect(createSqliteRunRepository(db).listRevising()).toEqual([]);
  });

  test("leaves out the runs that create a pull request", () => {
    addWorkItem("item-a", "running");
    createSqliteRunRepository(db).add(newRun("run-1"));

    expect(createSqliteRunRepository(db).listRevising()).toEqual([]);
  });

  test("leaves out a revision run of an item that is not running or paused", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");

    expect(createSqliteRunRepository(db).listRevising()).toEqual([]);
  });

  test("includes an item that was deleted", () => {
    addWorkItem("item-a", "running");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");
    createSqliteWorkItemRepository(db).markDeleted("item-a", FINISHED_AT);

    expect(
      createSqliteRunRepository(db)
        .listRevising()
        .map((run) => run.id),
    ).toEqual(["run-2"]);
  });

  test("throws for an item with an invalid kind", () => {
    addWorkItem("item-a", "running");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");
    db.run(sql`UPDATE work_items SET kind = 'unknown'`);

    expect(() => createSqliteRunRepository(db).listRevising()).toThrow(
      "Invalid work item row item-a: kind invalid_value",
    );
  });
});

describe("listAnsweredRevisionsInReview", () => {
  // 答えだけで終えた修正の実行を足す。成功にし、確認待ちへ戻した履歴の行を書く。
  function addAnsweredRevision(
    id: string,
    workItemId: string,
    origin: string,
    reason: string,
    overrides: Partial<NewRun> = {},
  ) {
    addRevisionRun(id, workItemId, origin, { attempt: 2, ...overrides });
    createSqliteRunRepository(db).update(id, {
      result: "succeeded",
      finishedAt: FINISHED_AT,
    });
    db.insert(workItemStatusChanges)
      .values({
        workItemId,
        runId: id,
        fromStatus: "running",
        toStatus: "in_review",
        changedAt: FINISHED_AT,
        reason,
        actor: "factory",
      })
      .run();
  }

  function listed() {
    return createSqliteRunRepository(db)
      .listAnsweredRevisionsInReview()
      .map(({ run, reason }) => [run.id, reason]);
  }

  test.each(["request_answered", "request_declined"] as const)(
    "lists the revision run that ended with %s and is the latest run of an item in review",
    (reason) => {
      addWorkItem("item-a", "in_review");
      addSucceededRun("run-1", "item-a");
      addAnsweredRevision("run-2", "item-a", "run-1", reason);

      expect(listed()).toEqual([["run-2", reason]]);
    },
  );

  test("leaves out a revision run that updated the pull request", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addAnsweredRevision("run-2", "item-a", "run-1", "pr_updated");

    expect(listed()).toEqual([]);
  });

  test("leaves out an answered run when a newer run exists", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addAnsweredRevision("run-2", "item-a", "run-1", "request_answered");
    addRevisionRun("run-3", "item-a", "run-1", {
      attempt: 3,
      startedAt: new Date(FINISHED_AT.getTime() + 1000),
    });

    expect(listed()).toEqual([]);
  });

  test("leaves out an item that is no longer in review", () => {
    addWorkItem("item-a", "done");
    addSucceededRun("run-1", "item-a");
    addAnsweredRevision("run-2", "item-a", "run-1", "request_answered");

    expect(listed()).toEqual([]);
  });

  test("leaves out an item that was deleted", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addAnsweredRevision("run-2", "item-a", "run-1", "request_answered");
    createSqliteWorkItemRepository(db).markDeleted("item-a", FINISHED_AT);

    expect(listed()).toEqual([]);
  });

  test("leaves out a run that creates a pull request", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    db.insert(workItemStatusChanges)
      .values({
        workItemId: "item-a",
        runId: "run-1",
        fromStatus: "running",
        toStatus: "in_review",
        changedAt: FINISHED_AT,
        reason: "request_answered",
        actor: "factory",
      })
      .run();

    expect(listed()).toEqual([]);
  });

  test("lists the newest first across items", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addSucceededRun("run-1", "item-a");
    addSucceededRun("run-3", "item-b");
    addAnsweredRevision("run-2", "item-a", "run-1", "request_answered");
    addAnsweredRevision("run-4", "item-b", "run-3", "request_declined", {
      startedAt: FINISHED_AT,
    });

    expect(listed()).toEqual([
      ["run-4", "request_declined"],
      ["run-2", "request_answered"],
    ]);
  });
});

describe("listFailedRevisionsInReview", () => {
  // 失敗で終えた修正の実行を足す。
  function addFailedRevision(
    id: string,
    workItemId: string,
    origin: string,
    attempt: number,
  ) {
    addRevisionRun(id, workItemId, origin, { attempt });
    createSqliteRunRepository(db).update(id, {
      result: "failed",
      failureKind: "branch_diverged",
      finishedAt: FINISHED_AT,
    });
  }

  test("lists the failed revision run that is the latest run of an item in review", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addFailedRevision("run-2", "item-a", "run-1", 2);

    expect(
      createSqliteRunRepository(db)
        .listFailedRevisionsInReview()
        .map((run) => run.id),
    ).toEqual(["run-2"]);
  });

  test("leaves out a failed revision run when a newer run exists", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addFailedRevision("run-2", "item-a", "run-1", 2);
    addRevisionRun("run-3", "item-a", "run-1", {
      attempt: 3,
      startedAt: STARTED_AT,
    });

    expect(createSqliteRunRepository(db).listFailedRevisionsInReview()).toEqual(
      [],
    );
  });

  test("breaks a tie of the start time by the attempt", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addFailedRevision("run-2", "item-a", "run-1", 2);
    addRevisionRun("run-3", "item-a", "run-1", { attempt: 3 });
    createSqliteRunRepository(db).update("run-3", { result: "succeeded" });

    expect(createSqliteRunRepository(db).listFailedRevisionsInReview()).toEqual(
      [],
    );
  });

  test("leaves out a failed revision run that an older run precedes", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addFailedRevision("run-2", "item-a", "run-1", 2);
    addRevisionRun("run-0", "item-a", "run-1", {
      attempt: 1,
      startedAt: new Date(STARTED_AT.getTime() - 1000),
    });

    expect(
      createSqliteRunRepository(db)
        .listFailedRevisionsInReview()
        .map((run) => run.id),
    ).toEqual(["run-2"]);
  });

  test.each([
    ["canceled", { result: "canceled" }],
    ["succeeded", { result: "succeeded" }],
  ] as const)("leaves out a %s revision run", (_case, changes) => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");
    createSqliteRunRepository(db).update("run-2", changes);

    expect(createSqliteRunRepository(db).listFailedRevisionsInReview()).toEqual(
      [],
    );
  });

  test("leaves out a failed run that creates a pull request", () => {
    addWorkItem("item-a", "in_review");
    createSqliteRunRepository(db).add(newRun("run-1"));
    createSqliteRunRepository(db).update("run-1", { result: "failed" });

    expect(createSqliteRunRepository(db).listFailedRevisionsInReview()).toEqual(
      [],
    );
  });

  test("leaves out an item that is no longer in review", () => {
    addWorkItem("item-a", "done");
    addSucceededRun("run-1", "item-a");
    addFailedRevision("run-2", "item-a", "run-1", 2);

    expect(createSqliteRunRepository(db).listFailedRevisionsInReview()).toEqual(
      [],
    );
  });

  test("leaves out an item that was deleted", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    addFailedRevision("run-2", "item-a", "run-1", 2);
    createSqliteWorkItemRepository(db).markDeleted("item-a", FINISHED_AT);

    expect(createSqliteRunRepository(db).listFailedRevisionsInReview()).toEqual(
      [],
    );
  });

  test("lists the newest first across items", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addSucceededRun("run-1", "item-a");
    addSucceededRun("run-3", "item-b");
    addFailedRevision("run-2", "item-a", "run-1", 2);
    addRevisionRun("run-4", "item-b", "run-3", {
      attempt: 2,
      startedAt: FINISHED_AT,
    });
    createSqliteRunRepository(db).update("run-4", { result: "failed" });

    expect(
      createSqliteRunRepository(db)
        .listFailedRevisionsInReview()
        .map((run) => run.id),
    ).toEqual(["run-4", "run-2"]);
  });
});

describe("pause", () => {
  const PAUSED_AT = new Date("2026-12-04T09:00:00.000Z");

  test("starts without a pause", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    expect(repository.findById("run-1")).toMatchObject({
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
      pausedMs: 0,
    });
  });

  test("reads back the pause", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    const pause = {
      result: "paused",
      pauseReason: "usage_limit",
      pausedAt: PAUSED_AT,
      resumeAt: new Date("2026-12-04T10:00:00.000Z"),
      resumeRequestedAt: new Date("2026-12-04T09:30:00.000Z"),
      pausedMs: 60_000,
    } as const;

    repository.update("run-1", pause);

    expect(repository.findById("run-1")).toEqual(
      expect.objectContaining(pause),
    );
  });

  test("reads back the default branch", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));

    repository.update("run-1", { defaultBranch: "main" });

    expect(repository.findById("run-1")?.defaultBranch).toBe("main");
  });

  test("lists the paused runs oldest first", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-b", { startedAt: new Date(2), attempt: 2 }));
    repository.add(newRun("run-a", { startedAt: new Date(1) }));
    repository.add(newRun("run-c", { attempt: 3 }));
    repository.update("run-a", { result: "paused" });
    repository.update("run-b", { result: "paused" });

    expect(repository.listPaused().map((run) => run.id)).toEqual([
      "run-a",
      "run-b",
    ]);
  });

  test("tells the model of the last launch of a paused run", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    repository.add(newRun("run-2", { attempt: 2 }));
    repository.update("run-1", { result: "paused" });
    repository.update("run-2", { result: "paused" });
    for (const requestedModel of ["opus", "gpt-6.2-sol"]) {
      db.insert(runLaunches)
        .values({
          runId: "run-1",
          label: "implementing",
          initializedAt: new Date(1),
          requestedModel,
        })
        .run();
    }

    expect(
      repository.listPaused().map((run) => run.lastRequestedModel),
    ).toEqual(["gpt-6.2-sol", null]);
  });

  describe("the count of automatic resumes", () => {
    const AT = new Date("2026-12-04T09:00:00.000Z");

    // 一時停止の実行とタスクを作り、理由を指して、再開と再度の一時停止を1往復させる。
    function cycle(
      runId: string,
      reason: "factory_stopped_resume" | "resume",
    ): void {
      const items = createSqliteWorkItemRepository(db);
      items.setStatus("item-a", "paused", "running", {
        at: AT,
        actor: "factory",
        reason,
        runId,
        run: { result: "running", pauseReason: null },
      });
      items.setStatus("item-a", "running", "paused", {
        at: AT,
        actor: "factory",
        reason: "factory_stopped",
        runId,
        run: { result: "paused", pauseReason: "factory_stopped" },
      });
    }

    function setUpPausedRuns() {
      addWorkItem("item-a", "paused");
      const repository = createSqliteRunRepository(db);
      repository.add(newRun("run-1"));
      repository.add(newRun("run-2", { attempt: 2 }));
      repository.update("run-1", {
        result: "paused",
        pauseReason: "factory_stopped",
      });
      repository.update("run-2", {
        result: "paused",
        pauseReason: "factory_stopped",
      });
      return repository;
    }

    test("is zero for a run that the factory never resumed", () => {
      const repository = setUpPausedRuns();

      expect(repository.listPaused().map((run) => run.autoResumes)).toEqual([
        0, 0,
      ]);
    });

    test("counts each resume that the factory made after a stop", () => {
      const repository = setUpPausedRuns();
      cycle("run-1", "factory_stopped_resume");
      cycle("run-1", "factory_stopped_resume");

      expect(repository.listPaused().map((run) => run.autoResumes)).toEqual([
        2, 0,
      ]);
    });

    test("does not count a resume that a person asked for", () => {
      const repository = setUpPausedRuns();
      cycle("run-1", "resume");

      expect(repository.listPaused().map((run) => run.autoResumes)).toEqual([
        0, 0,
      ]);
    });
  });

  test("refuses an unknown pause reason", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    repository.add(newRun("run-1"));
    db.run(sql`UPDATE runs SET pause_reason = 'nope' WHERE id = 'run-1'`);

    expect(() => repository.findById("run-1")).toThrow(
      new Error("Invalid run row run-1: pauseReason invalid_value"),
    );
  });
});

describe("closedPullRequestRunIds", () => {
  const CHANGED_AT = new Date("2026-12-02T09:00:00.000Z");

  // 確認待ちのタスクの実行を、PR の結果で終わらせる。
  function finishInReview(
    workItemId: string,
    runId: string,
    reason: "pr_merged" | "pr_closed",
  ) {
    addWorkItem(workItemId, "in_review");
    addSucceededRun(runId, workItemId);
    createSqliteWorkItemRepository(db).finish(
      workItemId,
      "in_review",
      reason === "pr_merged" ? "done" : "canceled",
      { at: CHANGED_AT, actor: "factory", reason, runId },
    );
  }

  test("returns the runs whose pull request was closed", () => {
    finishInReview("item-a", "run-1", "pr_closed");

    expect(
      createSqliteRunRepository(db).closedPullRequestRunIds("item-a"),
    ).toEqual(new Set(["run-1"]));
  });

  test("leaves out a run whose pull request was merged", () => {
    finishInReview("item-a", "run-1", "pr_merged");

    expect(
      createSqliteRunRepository(db).closedPullRequestRunIds("item-a").size,
    ).toBe(0);
  });

  test("leaves out the runs of another work item", () => {
    finishInReview("item-b", "run-2", "pr_closed");

    expect(
      createSqliteRunRepository(db).closedPullRequestRunIds("item-a").size,
    ).toBe(0);
  });
});

describe("noCommitEndings", () => {
  // 修正の実行を、答えだけで終えたものにする。成功にし、確認待ちへ戻した履歴の行を書く。
  function endWithoutCommit(id: string, workItemId: string, reason: string) {
    addRevisionRun(id, workItemId, "run-1", { attempt: 2 });
    createSqliteRunRepository(db).update(id, {
      result: "succeeded",
      finishedAt: FINISHED_AT,
    });
    db.insert(workItemStatusChanges)
      .values({
        workItemId,
        runId: id,
        fromStatus: "running",
        toStatus: "in_review",
        changedAt: FINISHED_AT,
        reason,
        actor: "factory",
      })
      .run();
  }

  test.each(["request_answered", "request_declined"] as const)(
    "returns %s for the run that ended with it",
    (reason) => {
      addWorkItem("item-a", "in_review");
      addSucceededRun("run-1", "item-a");
      endWithoutCommit("run-2", "item-a", reason);

      expect(
        createSqliteRunRepository(db).noCommitEndings("item-a").get("run-2"),
      ).toBe(reason);
    },
  );

  test("leaves out a run that updated the pull request", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    endWithoutCommit("run-2", "item-a", "pr_updated");

    expect(createSqliteRunRepository(db).noCommitEndings("item-a").size).toBe(
      0,
    );
  });

  test("still returns the ending of a run when a newer run exists", () => {
    addWorkItem("item-a", "in_review");
    addSucceededRun("run-1", "item-a");
    endWithoutCommit("run-2", "item-a", "request_answered");
    addRevisionRun("run-3", "item-a", "run-1", {
      attempt: 3,
      startedAt: new Date(FINISHED_AT.getTime() + 1000),
    });

    expect(
      createSqliteRunRepository(db).noCommitEndings("item-a").get("run-2"),
    ).toBe("request_answered");
  });

  test("leaves out the runs of another work item", () => {
    addWorkItem("item-a", "in_review");
    addWorkItem("item-b", "in_review");
    addSucceededRun("run-1", "item-a");
    endWithoutCommit("run-2", "item-a", "request_answered");

    expect(createSqliteRunRepository(db).noCommitEndings("item-b").size).toBe(
      0,
    );
  });
});

describe("lastPushedSha", () => {
  const FIRST = "1".repeat(40);
  const SECOND = "2".repeat(40);

  test("returns the commit that the run which created the pull request pushed", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });

    expect(repository.lastPushedSha("run-1")).toBe(FIRST);
  });

  test("returns the commit of the latest revision run that pushed", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { pushedSha: SECOND });

    expect(repository.lastPushedSha("run-1")).toBe(SECOND);
  });

  test("skips a later revision run that pushed nothing", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });

    expect(repository.lastPushedSha("run-1")).toBe(FIRST);
  });

  test("does not read the commit of another pull request of the same item", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });
    repository.add(
      newRun("run-3", {
        workItemId: "item-a",
        attempt: 3,
        startedAt: new Date(STARTED_AT.getTime() + 5000),
      }),
    );
    repository.update("run-3", { pushedSha: SECOND });

    expect(repository.lastPushedSha("run-1")).toBe(FIRST);
  });

  test("returns null when no run pushed", () => {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");

    expect(createSqliteRunRepository(db).lastPushedSha("run-1")).toBeNull();
  });
});

describe("prBodyHead", () => {
  test("returns the commit that the run with the newest body pushed", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { prBody: "first body", pushedSha: "a" });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { prBody: "second body", pushedSha: "b" });
    addRevisionRun("run-3", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 2000),
    });
    repository.update("run-3", { pushedSha: "c" });

    expect(repository.prBodyHead("run-1")).toBe("b");
  });

  test("returns nothing when no run wrote a body", () => {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");

    expect(createSqliteRunRepository(db).prBodyHead("run-1")).toBeNull();
  });
});

describe("prBodies", () => {
  test("returns the body that the run which created the pull request wrote", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { prBody: "first body" });

    expect(repository.prBodies("run-1")).toEqual(["first body"]);
  });

  test("returns the bodies of the pull request, the newest first", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { prBody: "first body" });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { prBody: "second body" });

    expect(repository.prBodies("run-1")).toEqual(["second body", "first body"]);
  });

  test("skips a later revision run that wrote no body", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { prBody: "first body" });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });

    expect(repository.prBodies("run-1")).toEqual(["first body"]);
  });

  test("skips a body that the run cleared", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { prBody: "first body" });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { prBody: "second body" });
    repository.update("run-2", { prBody: null });

    expect(repository.prBodies("run-1")).toEqual(["first body"]);
  });

  test("does not read the body of another pull request of the same item", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.add(
      newRun("run-3", {
        workItemId: "item-a",
        attempt: 3,
        startedAt: new Date(STARTED_AT.getTime() + 5000),
      }),
    );
    repository.update("run-3", { prBody: "other body" });

    expect(repository.prBodies("run-1")).toEqual([]);
  });

  test("returns nothing when no run wrote a body", () => {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");

    expect(createSqliteRunRepository(db).prBodies("run-1")).toEqual([]);
  });
});

describe("pushedAfter", () => {
  const SHA = "2".repeat(40);

  // 1つ目の PR を作った実行と、その PR への修正の実行 `run-2` を足す。
  function setUp() {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    return createSqliteRunRepository(db);
  }

  test("is true when a later revision run of the pull request pushed", () => {
    const repository = setUp();
    addRevisionRun("run-3", "item-a", "run-1", {
      attempt: 3,
      startedAt: new Date(STARTED_AT.getTime() + 2000),
    });
    repository.update("run-3", { pushedSha: SHA });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(true);
  });

  test("is false when a later revision run pushed nothing", () => {
    const repository = setUp();
    addRevisionRun("run-3", "item-a", "run-1", {
      attempt: 3,
      startedAt: new Date(STARTED_AT.getTime() + 2000),
    });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(false);
  });

  test("is false when only earlier runs pushed", () => {
    const repository = setUp();
    repository.update("run-1", { pushedSha: SHA });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(false);
  });

  test("tells a later run of the same start time by its attempt", () => {
    const repository = setUp();
    addRevisionRun("run-3", "item-a", "run-1", {
      attempt: 3,
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-3", { pushedSha: SHA });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(true);
  });

  test("does not count a run of the same start time with an earlier attempt", () => {
    const repository = setUp();
    addRevisionRun("run-0", "item-a", "run-1", {
      attempt: 1,
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-0", { pushedSha: SHA });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(false);
  });

  test("does not count the run itself", () => {
    const repository = setUp();
    repository.update("run-2", { pushedSha: SHA });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(false);
  });

  test("does not count a run of another pull request", () => {
    const repository = setUp();
    repository.add(
      newRun("run-9", {
        workItemId: "item-a",
        attempt: 9,
        startedAt: new Date(STARTED_AT.getTime() + 9000),
      }),
    );
    repository.update("run-9", { pushedSha: SHA });

    expect(repository.pushedAfter("run-1", "run-2")).toBe(false);
  });

  test("is false for a run that does not exist", () => {
    expect(setUp().pushedAfter("run-1", "missing")).toBe(false);
  });
});

describe("pushedSince", () => {
  const SHA = "2".repeat(40);
  const AFTER_RUN_1 = new Date(STARTED_AT.getTime() + 500);

  function setUp() {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");
    return createSqliteRunRepository(db);
  }

  test("is true when a run of the pull request that started after the time pushed", () => {
    const repository = setUp();
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { pushedSha: SHA });

    expect(repository.pushedSince("run-1", AFTER_RUN_1)).toBe(true);
  });

  test("is false when a run that started after the time pushed nothing", () => {
    const repository = setUp();
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });

    expect(repository.pushedSince("run-1", AFTER_RUN_1)).toBe(false);
  });

  test("is false when only a run that started before the time pushed", () => {
    const repository = setUp();
    repository.update("run-1", { pushedSha: SHA });

    expect(repository.pushedSince("run-1", AFTER_RUN_1)).toBe(false);
  });

  test("does not count a run of another pull request", () => {
    const repository = setUp();
    repository.add(
      newRun("run-9", {
        workItemId: "item-a",
        attempt: 9,
        startedAt: new Date(STARTED_AT.getTime() + 9000),
      }),
    );
    repository.update("run-9", { pushedSha: SHA });

    expect(repository.pushedSince("run-1", AFTER_RUN_1)).toBe(false);
  });
});

describe("pushedShas", () => {
  const FIRST = "1".repeat(40);
  const SECOND = "2".repeat(40);

  test("returns the commits that the run of the pull request and its revision runs pushed", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { pushedSha: SECOND });

    expect(repository.pushedShas("run-1").toSorted()).toEqual([FIRST, SECOND]);
  });

  test("returns a commit once when two runs pushed it", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { pushedSha: FIRST });

    expect(repository.pushedShas("run-1")).toEqual([FIRST]);
  });

  test("does not return the commits of another pull request of the same item", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    repository.update("run-1", { pushedSha: FIRST });
    repository.add(
      newRun("run-3", {
        workItemId: "item-a",
        attempt: 3,
        startedAt: new Date(STARTED_AT.getTime() + 5000),
      }),
    );
    repository.update("run-3", { pushedSha: SECOND });

    expect(repository.pushedShas("run-1")).toEqual([FIRST]);
  });

  test("returns nothing when no run pushed", () => {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");

    expect(createSqliteRunRepository(db).pushedShas("run-1")).toEqual([]);
  });
});

describe("targetShas", () => {
  const FIRST = "1".repeat(40);
  const SECOND = "2".repeat(40);

  test("returns the default branch tips that the revision runs of the pull request recorded", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { targetSha: FIRST });
    addRevisionRun("run-3", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 2000),
    });
    repository.update("run-3", { targetSha: SECOND });

    expect(repository.targetShas("run-1").toSorted()).toEqual([FIRST, SECOND]);
  });

  test("returns a tip once when two runs recorded it", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { targetSha: FIRST });
    addRevisionRun("run-3", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 2000),
    });
    repository.update("run-3", { targetSha: FIRST });

    expect(repository.targetShas("run-1")).toEqual([FIRST]);
  });

  test("does not return the tips of another pull request of the same item", () => {
    addWorkItem("item-a");
    const repository = createSqliteRunRepository(db);
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1", {
      startedAt: new Date(STARTED_AT.getTime() + 1000),
    });
    repository.update("run-2", { targetSha: FIRST });
    addSucceededRun("run-3", "item-a");
    addRevisionRun("run-4", "item-a", "run-3", {
      startedAt: new Date(STARTED_AT.getTime() + 2000),
    });
    repository.update("run-4", { targetSha: SECOND });

    expect(repository.targetShas("run-1")).toEqual([FIRST]);
  });

  test("returns nothing when no revision run recorded a tip", () => {
    addWorkItem("item-a");
    addSucceededRun("run-1", "item-a");
    addRevisionRun("run-2", "item-a", "run-1");

    expect(createSqliteRunRepository(db).targetShas("run-1")).toEqual([]);
  });
});

describe("listPullRequestCreations", () => {
  // PR を付けた実行を足す。`attempt` と `startedAt` は、並びを確かめるために変える。
  function addRunWithPullRequest(
    id: string,
    overrides: {
      workItemId?: string;
      repository?: string;
      prNumber?: number | null;
      startedAt?: Date;
    } = {},
  ) {
    const repository = createSqliteRunRepository(db);
    repository.add(
      newRun(id, {
        workItemId: overrides.workItemId ?? "item-a",
        repository: overrides.repository ?? "acme/web",
        startedAt: overrides.startedAt ?? STARTED_AT,
      }),
    );
    const prNumber = overrides.prNumber === undefined ? 7 : overrides.prNumber;
    if (prNumber !== null) repository.update(id, { prNumber });
  }

  test("returns the run that created the pull request, with its work item", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1");

    expect(
      createSqliteRunRepository(db).listPullRequestCreations("acme/web", 7),
    ).toEqual([
      {
        runId: "run-1",
        workItemId: "item-a",
        repositoryId: null,
        pushedSha: null,
      },
    ]);
  });

  test("returns the commit that the run pushed", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1");
    createSqliteRunRepository(db).update("run-1", {
      pushedSha: "a".repeat(40),
    });

    expect(
      createSqliteRunRepository(db)
        .listPullRequestCreations("acme/web", 7)
        .map((creation) => creation.pushedSha),
    ).toEqual(["a".repeat(40)]);
  });

  test("returns the GitHub ID of the repository that the run recorded", () => {
    addWorkItem("item-a");
    createSqliteRunRepository(db).add(
      newRun("run-1", { repositoryId: "R_1", repository: "acme/web" }),
    );
    createSqliteRunRepository(db).update("run-1", { prNumber: 7 });

    expect(
      createSqliteRunRepository(db)
        .listPullRequestCreations("acme/web", 7)
        .map((creation) => creation.repositoryId),
    ).toEqual(["R_1"]);
  });

  test("reads the GitHub ID of the repository of a run back", () => {
    addWorkItem("item-a");
    createSqliteRunRepository(db).add(newRun("run-1", { repositoryId: "R_1" }));

    expect(createSqliteRunRepository(db).findById("run-1")?.repositoryId).toBe(
      "R_1",
    );
  });

  test("reads a run without the GitHub ID of its repository as null", () => {
    addWorkItem("item-a");
    createSqliteRunRepository(db).add(newRun("run-1"));

    expect(createSqliteRunRepository(db).findById("run-1")?.repositoryId).toBe(
      null,
    );
  });

  test("looks the runs up by the number of the pull request", () => {
    const plan = db
      .all(
        sql`EXPLAIN QUERY PLAN SELECT id FROM runs WHERE origin_run_id IS NULL AND pr_number = 7 AND lower(repository) = 'acme/web'`,
      )
      .map((row) => JSON.stringify(row));

    expect(plan.some((row) => row.includes("runs_pr_number_idx"))).toBe(true);
  });

  test("does not return a run of the same number in another repository", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1", { repository: "acme/api" });

    expect(
      createSqliteRunRepository(db).listPullRequestCreations("acme/web", 7),
    ).toEqual([]);
  });

  test("does not return a run of another number", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1", { prNumber: 8 });

    expect(
      createSqliteRunRepository(db).listPullRequestCreations("acme/web", 7),
    ).toEqual([]);
  });

  test("does not return a run that created no pull request", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1", { prNumber: null });

    expect(
      createSqliteRunRepository(db).listPullRequestCreations("acme/web", 7),
    ).toEqual([]);
  });

  test("does not tell the letter case of the repository", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1", { repository: "Acme/Web" });

    expect(
      createSqliteRunRepository(db).listPullRequestCreations("acme/WEB", 7),
    ).toEqual([
      {
        runId: "run-1",
        workItemId: "item-a",
        repositoryId: null,
        pushedSha: null,
      },
    ]);
  });

  test("does not return a revision run, which only reuses the pull request", () => {
    addWorkItem("item-a");
    addRunWithPullRequest("run-1");
    addRunWithPullRequest("run-2");
    db.run(sql`UPDATE runs SET origin_run_id = 'run-1' WHERE id = 'run-2'`);

    expect(
      createSqliteRunRepository(db).listPullRequestCreations("acme/web", 7),
    ).toEqual([
      {
        runId: "run-1",
        workItemId: "item-a",
        repositoryId: null,
        pushedSha: null,
      },
    ]);
  });

  test("returns the runs from the newest start", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    addRunWithPullRequest("run-1", { workItemId: "item-a" });
    addRunWithPullRequest("run-2", {
      workItemId: "item-b",
      startedAt: FINISHED_AT,
    });

    expect(
      createSqliteRunRepository(db)
        .listPullRequestCreations("acme/web", 7)
        .map((creation) => creation.runId),
    ).toEqual(["run-2", "run-1"]);
  });

  test("returns the run of the larger id first when the runs started together", () => {
    addWorkItem("item-a");
    addWorkItem("item-b");
    addRunWithPullRequest("run-1", { workItemId: "item-a" });
    addRunWithPullRequest("run-2", { workItemId: "item-b" });

    expect(
      createSqliteRunRepository(db)
        .listPullRequestCreations("acme/web", 7)
        .map((creation) => creation.runId),
    ).toEqual(["run-2", "run-1"]);
  });
});

describe("listConflictResolutions", () => {
  const HEAD = "a".repeat(40);
  const PUSHED = "b".repeat(40);

  // PR を作った実行 run-1 への、中身の種別が `kinds` の依頼で始めた修正の実行を足す。
  function addResolution(
    kinds: readonly string[],
    changes: RunChanges = {},
    repository = "acme/web",
  ) {
    addWorkItem("item-a");
    createSqliteRunRepository(db).add(newRun("run-1", { repository }));
    addRevisionRun("run-2", "item-a", "run-1", { repository });
    createSqliteRunRepository(db).update("run-2", {
      prNumber: 7,
      conflictHeadSha: HEAD,
      pushedSha: PUSHED,
      ...changes,
    });
    db.run(
      sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id) VALUES ('request-1', 'item-a', 'run-1', 1, 'run-2')`,
    );
    for (const [position, kind] of kinds.entries()) {
      db.run(
        sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES (${`entry-${position}`}, 'request-1', ${position}, ${kind}, 'Body')`,
      );
    }
  }

  function list(repository = "acme/web", prNumber = 7) {
    return createSqliteRunRepository(db).listConflictResolutions(
      repository,
      prNumber,
    );
  }

  test.each([
    ["the factory queued", ["auto_conflict"]],
    ["a person asked for", ["conflict"]],
    ["both asked for", ["conflict", "auto_conflict"]],
  ])("returns once the run of a resolution that %s", (_who, kinds) => {
    addResolution(kinds);

    expect(list()).toEqual([{ headSha: HEAD, pushedSha: PUSHED }]);
  });

  test.each([
    ["a request of a person", "screen"],
    ["a comment on GitHub", "review_comment"],
    ["a finding of a review", "review_finding"],
    ["an unknown kind", "something_else"],
  ])("does not return a run that also carried %s", (_what, kind) => {
    addResolution(["auto_conflict", kind]);

    expect(list()).toEqual([]);
  });

  test("does not return a run whose request has no entry", () => {
    addResolution([]);

    expect(list()).toEqual([]);
  });

  test("does not return a run whose request cannot be found", () => {
    addResolution(["auto_conflict"]);
    db.run(sql`UPDATE change_requests SET run_id = NULL`);

    expect(list()).toEqual([]);
  });

  test("does not return a run that did not push", () => {
    addResolution(["auto_conflict"], { pushedSha: null });

    expect(list()).toEqual([]);
  });

  test("does not return a run that had no conflict to resolve", () => {
    addResolution(["auto_conflict"], { conflictHeadSha: null });

    expect(list()).toEqual([]);
  });

  test("does not return a run on another pull request", () => {
    addResolution(["auto_conflict"]);

    expect([list("acme/web", 8), list("acme/api", 7)]).toEqual([[], []]);
  });

  test("does not tell the letter case of the repository", () => {
    addResolution(["auto_conflict"], {}, "Acme/Web");

    expect(list("acme/WEB")).toEqual([{ headSha: HEAD, pushedSha: PUSHED }]);
  });
});

describe("listRevisionPushes", () => {
  const HEAD = "a".repeat(40);
  const PUSHED = "b".repeat(40);
  const REVIEWED = "c".repeat(40);

  // PR を作った実行 run-1 への、中身の種別が `kinds` の依頼で始めた修正の実行 run-2 を足す。
  function addPush(
    kinds: readonly string[],
    changes: RunChanges = {},
    repository = "acme/web",
  ) {
    addWorkItem("item-a");
    createSqliteRunRepository(db).add(newRun("run-1", { repository }));
    createSqliteRunRepository(db).update("run-1", {
      prNumber: 7,
      baseSha: "e".repeat(40),
      pushedSha: HEAD,
    });
    addRevisionRun("run-2", "item-a", "run-1", { repository });
    createSqliteRunRepository(db).update("run-2", {
      prNumber: 7,
      baseSha: HEAD,
      pushedSha: PUSHED,
      ...changes,
    });
    db.run(
      sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id) VALUES ('request-1', 'item-a', 'run-1', 1, 'run-2')`,
    );
    for (const [position, kind] of kinds.entries()) {
      db.run(
        sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES (${`entry-${position}`}, 'request-1', ${position}, ${kind}, 'Body')`,
      );
    }
  }

  // 1つ目の中身に、レビューの指摘の出どころを足す。
  function addFindingOrigin(reviewRunId: string | null) {
    db.run(
      sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title) VALUES ('entry-0', ${reviewRunId}, 0, ${REVIEWED}, 'must', 'Title')`,
    );
  }

  // 方式が `mode` のレビューの記録を、実行 run-3 に足す。
  function addReview(mode: string) {
    createSqliteRunRepository(db).add(newRun("run-3", { attempt: 3 }));
    db.run(
      sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at) VALUES ('PR_1', 'acme/web', 'R_1', 7, 'https://github.com/acme/web/pull/7', 'label', 'added', 1)`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, github_node_id, run_id, head_sha, viewer_login, config_sha, mode, trigger, created_at) VALUES ('review-1', 'PR_1', 'run-3', ${REVIEWED}, 'me', ${HEAD}, ${mode}, 'label', 1)`,
    );
  }

  function list(repository = "acme/web", prNumber = 7) {
    return createSqliteRunRepository(db).listRevisionPushes(
      repository,
      prNumber,
    );
  }

  test("returns the push with every entry, and an unknown kind as null", () => {
    addPush(["screen", "auto_conflict", "something_else"]);

    expect(list()).toEqual([
      {
        headSha: HEAD,
        pushedSha: PUSHED,
        entries: [
          { kind: "screen", finding: null },
          { kind: "auto_conflict", finding: null },
          { kind: null, finding: null },
        ],
      },
    ]);
  });

  test.each([
    ["executing", "executing"],
    ["read_only", "read_only"],
    ["something_else", null],
  ] as const)(
    "reads the origin of a finding of a review in the mode %s",
    (mode, expected) => {
      addPush(["review_finding"]);
      addReview(mode);
      addFindingOrigin("run-3");

      expect(list()[0]?.entries).toEqual([
        {
          kind: "review_finding",
          finding: { reviewMode: expected, reviewedHeadSha: REVIEWED },
        },
      ]);
    },
  );

  test("reads the mode that the pull request allowed when the review only read because of its model", () => {
    addPush(["review_finding"]);
    addReview("read_only");
    db.run(sql`UPDATE pull_request_reviews SET allowed_mode = 'executing'`);
    addFindingOrigin("run-3");

    expect(list()[0]?.entries[0]?.finding?.reviewMode).toBe("executing");
  });

  test("reads a finding whose review is gone without a mode", () => {
    addPush(["review_finding"]);
    addFindingOrigin(null);

    expect(list()[0]?.entries).toEqual([
      {
        kind: "review_finding",
        finding: { reviewMode: null, reviewedHeadSha: REVIEWED },
      },
    ]);
  });

  test("keeps a finding that has no record of its origin", () => {
    addPush(["review_finding"]);

    expect(list()[0]?.entries).toEqual([
      { kind: "review_finding", finding: null },
    ]);
  });

  test("takes the head before the merge for a run that started from a merge", () => {
    addPush(["conflict"], {
      baseSha: "d".repeat(40),
      conflictHeadSha: HEAD,
    });

    expect(list()[0]?.headSha).toBe(HEAD);
  });

  test("does not return a run without the head that it started from", () => {
    addPush(["screen"], { baseSha: null });

    expect(list()).toEqual([]);
  });

  test("does not return a run that did not push", () => {
    addPush(["screen"], { pushedSha: null });

    expect(list()).toEqual([]);
  });

  test("does not return a run whose request cannot be found", () => {
    addPush(["screen"]);
    db.run(sql`UPDATE change_requests SET run_id = NULL`);

    expect(list()).toEqual([]);
  });

  test("does not return the run that made the pull request", () => {
    addPush(["screen"]);
    db.run(sql`UPDATE change_requests SET run_id = 'run-1'`);

    expect(list()).toEqual([]);
  });

  test("does not return a run on another pull request", () => {
    addPush(["screen"]);

    expect([list("acme/web", 8), list("acme/api", 7)]).toEqual([[], []]);
  });

  test("does not tell the letter case of the repository", () => {
    addPush(["screen"], {}, "Acme/Web");

    expect(list("acme/WEB")).toHaveLength(1);
  });
});
