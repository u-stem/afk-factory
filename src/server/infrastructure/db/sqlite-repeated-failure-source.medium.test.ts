import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  CHANGED_BEFORE_START_DETAIL,
  INTERRUPTED_RUN_DETAIL,
} from "@/server/application/aborted-runs";
import type { RepeatedFailureFilter } from "@/server/application/ports/repeated-failure-source";
import type { RunChanges } from "@/server/application/ports/run-repository";
import type { MetricsPeriod } from "@/server/domain/metrics";
import type { WorkItemKind, WorkItemSource } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteRepeatedFailureSource } from "@/server/infrastructure/db/sqlite-repeated-failure-source";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const INSIDE = new Date("2026-12-03T00:00:00.000Z");
const FINISHED = new Date("2026-12-03T01:00:00.000Z");
const OUTSIDE = new Date("2026-12-10T00:00:00.000Z");
const PERIOD: MetricsPeriod = {
  since: new Date("2026-12-02T00:00:00.000Z"),
  until: new Date("2026-12-05T00:00:00.000Z"),
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function addItem(
  id: string,
  kind: WorkItemKind = "feature",
  source: WorkItemSource = "ui",
) {
  createSqliteWorkItemRepository(db).add({
    id,
    source,
    title: `Title of ${id}`,
    kind,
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
  repository = "acme/web",
  attempt = 1,
) {
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt,
    repository,
    branch: `feature/afk-${id}`,
    startedAt,
  });
  runs.update(id, changes);
}

const CHECKS_FAILED: RunChanges = {
  result: "failed",
  failureKind: "checks_failed",
  failureDetail: "lint failed: secret text",
  failedCheck: "lint",
  finishedAt: FINISHED,
};

function read(period: MetricsPeriod = PERIOD, filter?: RepeatedFailureFilter) {
  return createSqliteRepeatedFailureSource(db).read(period, filter);
}

describe("createSqliteRepeatedFailureSource", () => {
  test("reads a failed run of the period with what groups it", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED, "acme/web", 2);

    expect(read()).toEqual([
      {
        runId: "run-1",
        workItemId: "item-a",
        attempt: 2,
        repository: "acme/web",
        failureKind: "checks_failed",
        failedCheck: "lint",
        claudeCodeVersions: [],
        startedAt: INSIDE,
        failedAt: FINISHED,
      },
    ]);
  });

  describe("claudeCodeVersions", () => {
    function addLaunch(runId: string, claudeCodeVersion: string | null) {
      createSqliteRunLaunchRepository(db).add(
        {
          runId,
          label: "implementing",
          claudeCodeVersion,
          initializedAt: INSIDE,
          telemetryKey: null,
          requestedModel: null,
          requestedEffort: null,
          model: null,
          usedModels: null,
          callTotals: null,
        },
        { sessionId: "session-1", toolSet: "work" },
      );
    }

    test("reads the versions of the launches of a run in the order they ran", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
      addLaunch("run-1", "2.1.2");
      addLaunch("run-1", "2.1.1");

      expect(read()[0]?.claudeCodeVersions).toEqual(["2.1.2", "2.1.1"]);
    });

    test("reads a version once when launches share it", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
      addLaunch("run-1", "2.1.2");
      addLaunch("run-1", "2.1.2");

      expect(read()[0]?.claudeCodeVersions).toEqual(["2.1.2"]);
    });

    test("leaves out a launch that did not know its version", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
      addLaunch("run-1", null);

      expect(read()[0]?.claudeCodeVersions).toEqual([]);
    });

    test("keeps the versions of each run apart", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
      addRun("run-2", "item-a", INSIDE, CHECKS_FAILED, "acme/web", 2);
      addLaunch("run-1", "2.1.1");
      addLaunch("run-2", "2.1.2");

      expect(read().map((run) => run.claudeCodeVersions)).toEqual([
        ["2.1.1"],
        ["2.1.2"],
      ]);
    });

    test("reads the versions of a run that the filter keeps", () => {
      addItem("item-a", "feature", "ui");
      addItem("item-b", "feature", "mcp");
      addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
      addRun("run-2", "item-b", INSIDE, CHECKS_FAILED);
      addLaunch("run-1", "2.1.1");
      addLaunch("run-2", "2.1.2");

      expect(
        read(PERIOD, { excludeSource: "mcp" }).map(
          (run) => run.claudeCodeVersions,
        ),
      ).toEqual([["2.1.1"]]);
    });
  });

  test("does not read the detail of the failure", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(Object.keys(read()[0] ?? {})).not.toContain("failureDetail");
  });

  test("takes the start of the run as the failure time when it has no end", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { ...CHECKS_FAILED, finishedAt: null });

    expect(read()[0]?.failedAt).toEqual(INSIDE);
  });

  test("reads a run that started on the first day of the period", () => {
    addItem("item-a");
    addRun("run-1", "item-a", PERIOD.since ?? INSIDE, CHECKS_FAILED);

    expect(read()).toHaveLength(1);
  });

  test("leaves out a run that started before the period", () => {
    addItem("item-a");
    addRun("run-1", "item-a", CREATED_AT, CHECKS_FAILED);

    expect(read()).toEqual([]);
  });

  test("leaves out a run that started on the end of the period", () => {
    addItem("item-a");
    addRun("run-1", "item-a", PERIOD.until ?? OUTSIDE, CHECKS_FAILED);

    expect(read()).toEqual([]);
  });

  test("reads every run when the period has no ends", () => {
    addItem("item-a");
    addRun("run-1", "item-a", CREATED_AT, CHECKS_FAILED);
    addRun("run-2", "item-a", OUTSIDE, CHECKS_FAILED);

    expect(read({ since: null, until: null })).toHaveLength(2);
  });

  test("leaves out a run that did not fail", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded" });

    expect(read()).toEqual([]);
  });

  test("leaves out a canceled run", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "canceled",
      failureKind: "agent_error",
    });

    expect(read()).toEqual([]);
  });

  test("leaves out a failed run without a kind", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "failed" });

    expect(read()).toEqual([]);
  });

  test("leaves out a run that the factory aborted when it stopped", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "failed",
      failureKind: "agent_error",
      failureDetail: INTERRUPTED_RUN_DETAIL,
    });

    expect(read()).toEqual([]);
  });

  test("leaves out a run that the factory aborted before it started", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "failed",
      failureKind: "agent_error",
      failureDetail: CHANGED_BEFORE_START_DETAIL,
    });

    expect(read()).toEqual([]);
  });

  test("reads a failure of the agent that has another detail", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "failed",
      failureKind: "agent_error",
      failureDetail: "the agent exited with 1",
    });

    expect(read()).toHaveLength(1);
  });

  test("leaves out the runs of an investigation item", () => {
    addItem("item-a", "investigation");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(read()).toEqual([]);
  });

  test("leaves out the runs of a setup item", () => {
    addItem("item-a", "setup");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(read()).toEqual([]);
  });

  test("reads the runs of a bug and of a chore", () => {
    addItem("item-a", "bug");
    addItem("item-b", "chore");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
    addRun("run-2", "item-b", INSIDE, CHECKS_FAILED);

    expect(read().map((run) => run.runId)).toEqual(["run-1", "run-2"]);
  });

  test("reads the runs of a work item marked as deleted", () => {
    addItem("item-a");
    db.run(sql`UPDATE work_items SET deleted_at = ${INSIDE.getTime()}`);
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(read()).toHaveLength(1);
  });

  test("reads a failed run that fixed a pull request", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    addRun("run-2", "item-a", INSIDE, CHECKS_FAILED, "acme/web", 2);
    db.run(sql`UPDATE runs SET origin_run_id = 'run-1' WHERE id = 'run-2'`);

    expect(read().map((run) => run.runId)).toEqual(["run-2"]);
  });

  test("reads the runs of every source when no source is excluded", () => {
    addItem("item-a", "chore", "improvement");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(read()).toHaveLength(1);
  });

  test("leaves out the runs of the work items of the excluded source", () => {
    addItem("item-a", "chore", "improvement");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(read(PERIOD, { excludeSource: "improvement" })).toEqual([]);
  });

  test("reads the runs of the other sources when it excludes a source", () => {
    addItem("item-a", "chore", "improvement");
    addItem("item-b", "chore", "ui");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
    addRun("run-2", "item-b", INSIDE, CHECKS_FAILED);

    expect(
      read(PERIOD, { excludeSource: "improvement" }).map((run) => run.runId),
    ).toEqual(["run-2"]);
  });

  test("reads in the order the runs started", () => {
    addItem("item-a");
    addRun("run-2", "item-a", FINISHED, CHECKS_FAILED);
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);

    expect(read().map((run) => run.runId)).toEqual(["run-1", "run-2"]);
  });

  test("refuses an unknown failure kind", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, CHECKS_FAILED);
    db.run(sql`UPDATE runs SET failure_kind = 'nope' WHERE id = 'run-1'`);

    expect(() => read()).toThrow(
      "Invalid run row run-1: failureKind invalid_value",
    );
  });
});
