import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { RunChanges } from "@/server/application/ports/run-repository";
import type { MetricsPeriod } from "@/server/domain/metrics";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { workItemStatusChanges } from "@/server/infrastructure/db/schema";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const INSIDE = new Date("2026-12-03T00:00:00.000Z");
const LATER = new Date("2026-12-04T00:00:00.000Z");
const OUTSIDE = new Date("2026-12-10T00:00:00.000Z");
const PERIOD: MetricsPeriod = {
  since: new Date("2026-12-02T00:00:00.000Z"),
  until: new Date("2026-12-05T00:00:00.000Z"),
};

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
});

afterEach(() => {
  db.$client.close();
});

function addItem(id: string) {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
}

function addRun(
  id: string,
  workItemId: string,
  startedAt: Date,
  changes: RunChanges = {},
) {
  const runs = createSqliteRunRepository(db);
  runs.add({
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt,
  });
  runs.update(id, changes);
}

function addChange(
  workItemId: string,
  runId: string | null,
  change: {
    readonly from: string;
    readonly to: string;
    readonly at: Date;
    readonly reason: string;
    readonly actor: "factory" | "human";
  },
) {
  db.insert(workItemStatusChanges)
    .values({
      workItemId,
      runId,
      fromStatus: change.from,
      toStatus: change.to,
      changedAt: change.at,
      reason: change.reason,
      actor: change.actor,
    })
    .run();
}

function read(period: MetricsPeriod = PERIOD) {
  return createSqliteMetricsSource(db).read(period);
}

describe("createSqliteMetricsSource", () => {
  test("reads a pull request merged in the period with its numbers", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "succeeded",
      prNumber: 7,
      fixCount: 1,
      humanCommitCount: 2,
    });
    addChange("item-a", "run-1", {
      from: "running",
      to: "in_review",
      at: INSIDE,
      reason: "pr_created",
      actor: "factory",
    });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(read().pullRequests).toEqual([
      {
        runId: "run-1",
        workItemId: "item-a",
        outcome: "merged",
        closeReason: null,
        humanCommitCount: 2,
        fixCount: 1,
        createdAt: CREATED_AT.getTime(),
        reviewedAt: INSIDE.getTime(),
      },
    ]);
  });

  test("takes the first time the run moved to review", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    addChange("item-a", "run-1", {
      from: "running",
      to: "in_review",
      at: INSIDE,
      reason: "pr_created",
      actor: "factory",
    });
    addChange("item-a", "run-1", {
      from: "running",
      to: "in_review",
      at: LATER,
      reason: "pr_created",
      actor: "factory",
    });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(read().pullRequests[0]?.reviewedAt).toBe(INSIDE.getTime());
  });

  test("has no review time for a run without the history of it", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: INSIDE,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(read().pullRequests[0]?.reviewedAt).toBeNull();
  });

  test("reads the reason of a pull request closed in the period", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "succeeded",
      prNumber: 7,
      closeReason: "defect",
    });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "canceled",
      at: INSIDE,
      reason: "pr_closed",
      actor: "factory",
    });

    expect(
      read().pullRequests.map((pr) => [pr.outcome, pr.closeReason]),
    ).toEqual([["closed", "defect"]]);
  });

  test.each([
    ["before the period", new Date("2026-12-01T23:59:59.999Z")],
    ["at the end of the period", new Date("2026-12-05T00:00:00.000Z")],
    ["after the period", OUTSIDE],
  ])(
    "leaves out a pull request that ended outside the period (%s)",
    (_case, at) => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      addChange("item-a", "run-1", {
        from: "in_review",
        to: "done",
        at,
        reason: "pr_merged",
        actor: "factory",
      });

      expect(read().pullRequests).toEqual([]);
    },
  );

  test("reads every pull request when the period has no ends", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: OUTSIDE,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(read({ since: null, until: null }).pullRequests.length).toBe(1);
  });

  test("reads the runs started in the period and whether the factory paused them", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded" });
    addRun("run-2", "item-a", INSIDE, { result: "failed" });
    addRun("run-3", "item-a", OUTSIDE, { result: "failed" });
    addChange("item-a", "run-1", {
      from: "running",
      to: "paused",
      at: INSIDE,
      reason: "usage_limit",
      actor: "factory",
    });
    addChange("item-a", "run-2", {
      from: "running",
      to: "paused",
      at: INSIDE,
      reason: "pause",
      actor: "human",
    });

    expect(read().startedRuns).toEqual([
      { result: "succeeded", pausedByFactory: true },
      { result: "failed", pausedByFactory: false },
    ]);
  });

  test("counts the retries in the period", () => {
    addItem("item-a");
    addChange("item-a", null, {
      from: "failed",
      to: "todo",
      at: INSIDE,
      reason: "retry",
      actor: "human",
    });
    addChange("item-a", null, {
      from: "failed",
      to: "todo",
      at: OUTSIDE,
      reason: "retry",
      actor: "human",
    });

    expect(read().retryCount).toBe(1);
  });

  test("reads every run of the items merged in the period", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "failed",
      costUsd: 1,
      activeMs: 100,
    });
    addRun("run-2", "item-a", LATER, {
      result: "succeeded",
      prNumber: 7,
      costUsd: 2,
      activeMs: 200,
    });
    addChange("item-a", "run-2", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(read().mergedItemRuns).toEqual([
      { costUsd: 1, activeMs: 100 },
      { costUsd: 2, activeMs: 200 },
    ]);
  });

  test("reads no runs of merged items when nothing was merged", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "failed", costUsd: 1 });

    expect(read().mergedItemRuns).toEqual([]);
  });

  test("refuses an unknown close reason", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    db.run(sql`UPDATE runs SET close_reason = 'nope' WHERE id = 'run-1'`);
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "canceled",
      at: INSIDE,
      reason: "pr_closed",
      actor: "factory",
    });

    expect(() => read()).toThrow(
      "Invalid run row run-1: closeReason invalid_value",
    );
  });

  test("refuses an unknown run result", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE);
    db.run(sql`UPDATE runs SET result = 'nope' WHERE id = 'run-1'`);

    expect(() => read()).toThrow("Invalid run row run-1: result invalid_value");
  });
});
