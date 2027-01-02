import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { eq, inArray, sql } from "drizzle-orm";

import type { RunChanges } from "@/server/application/ports/run-repository";
import type { ChangeSummary } from "@/server/domain/change-summary";
import {
  computeMetrics,
  computeSeriesMetrics,
  type MetricsPeriod,
  MODEL_CALL_GROUPS_READ,
} from "@/server/domain/metrics";
import {
  computeFailureCounts,
  type StartedRun,
} from "@/server/domain/metrics-failures";
import type { MetricsScope } from "@/server/domain/metrics-scope";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewAspect } from "@/server/domain/review-aspect";
import type { Coordination } from "@/server/domain/review-coordination";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  audits,
  changeRequestEntries,
  changeRequests,
  designRedos,
  failureRecording,
  githubPullRequests,
  inputRequests,
  prePrReviews,
  pullRequestReviews,
  requirementsRedos,
  reviewFindingHandoffs,
  runApiCalls,
  runLaunches,
  runs,
  serverStarts,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteReviewReaderRepository } from "@/server/infrastructure/db/sqlite-review-reader-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteServerStartStore } from "@/server/infrastructure/db/sqlite-server-start-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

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
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function addItem(
  id: string,
  kind: "feature" | "setup" | "investigation" | "review" = "feature",
  source: "ui" | "audit" = "ui",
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
) {
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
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

// 始めた実行の、数え方に使う分。タスクと時刻は、別のテストが確かめる。
type CountedRun = Omit<StartedRun, "workItem" | "startedAt">;

function countedRuns(): readonly CountedRun[] {
  return read().startedRuns.map(
    ({ workItem: _workItem, startedAt: _startedAt, ...counted }) => counted,
  );
}

// 理由の記録も、入力待ちもない、始めた実行。
function startedRun(
  result: StartedRun["result"],
  pausedByFactory: boolean,
): CountedRun {
  return {
    result,
    pausedByFactory,
    failureKind: null,
    awaitedInput: false,
    changeUnneeded: false,
  };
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
        humanChangeRequestCount: 0,
        findingRevisionCount: 0,
        humanInputCount: 0,
        fixCount: 1,
        createdAt: CREATED_AT.getTime(),
        reviewedAt: INSIDE.getTime(),
        inReviewMs: LATER.getTime() - INSIDE.getTime(),
        postMergeCi: null,
        hasLaterDefect: false,
        changeSummary: null,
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

  describe("the time a pull request waited in review", () => {
    const HOUR = 60 * 60 * 1000;
    const BASE = INSIDE.getTime();

    function at(hours: number): Date {
      return new Date(BASE + hours * HOUR);
    }

    function move(
      runId: string,
      change: { from: string; to: string; hours: number; reason: string },
    ) {
      addChange("item-a", runId, {
        from: change.from,
        to: change.to,
        at: at(change.hours),
        reason: change.reason,
        actor: "factory",
      });
    }

    function review(runId: string, hours: number) {
      move(runId, {
        from: "running",
        to: "in_review",
        hours,
        reason: "pr_created",
      });
    }

    function end(runId: string, hours: number, reason = "pr_merged") {
      move(runId, {
        from: "in_review",
        to: reason === "pr_merged" ? "done" : "canceled",
        hours,
        reason,
      });
    }

    function waits() {
      return read({ since: null, until: null }).pullRequests.map(
        (pr) => pr.inReviewMs,
      );
    }

    test("takes the whole time of a plain merge", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      review("run-1", 0);
      end("run-1", 5);

      expect(waits()).toEqual([5 * HOUR]);
    });

    test("takes the time of a closed pull request", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      review("run-1", 0);
      end("run-1", 2, "pr_closed");

      expect(waits()).toEqual([2 * HOUR]);
    });

    test("leaves out the time a fix request round trip took", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      addRun("run-fix", "item-a", at(1), { result: "succeeded" });
      review("run-1", 0);
      move("run-fix", {
        from: "in_review",
        to: "running",
        hours: 1,
        reason: "change_requested",
      });
      move("run-fix", {
        from: "running",
        to: "in_review",
        hours: 4,
        reason: "pr_updated",
      });
      end("run-1", 6);

      expect(waits()).toEqual([3 * HOUR]);
    });

    test("adds nothing for the tail when the pull request ended during a fix", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      addRun("run-fix", "item-a", at(1), { result: "canceled" });
      review("run-1", 0);
      move("run-fix", {
        from: "in_review",
        to: "running",
        hours: 1,
        reason: "change_requested",
      });
      move("run-1", {
        from: "running",
        to: "done",
        hours: 8,
        reason: "pr_merged",
      });

      expect(waits()).toEqual([HOUR]);
    });

    test("keeps the pull requests of one work item apart", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      addRun("run-2", "item-a", at(10), { result: "succeeded", prNumber: 8 });
      review("run-1", 0);
      end("run-1", 2, "pr_closed");
      review("run-2", 10);
      end("run-2", 14);

      expect(waits()).toEqual([2 * HOUR, 4 * HOUR]);
    });

    test("keeps a later pull request out when the times are equal", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      addRun("run-2", "item-a", INSIDE, { result: "succeeded", prNumber: 8 });
      review("run-1", 0);
      end("run-1", 3, "pr_closed");
      review("run-2", 3);
      end("run-2", 9);

      expect(waits()).toEqual([3 * HOUR, 6 * HOUR]);
    });

    test("has no time without the history of the move to review", () => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
      end("run-1", 5);

      expect(waits()).toEqual([null]);
    });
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

    expect(countedRuns()).toEqual([
      startedRun("succeeded", true),
      startedRun("failed", false),
    ]);
  });

  // 要件か設計を書いて人の承認を待つ一時停止は、決めたとおりの流れである。止まった実行に数えると、
  // 承認の門を使うほど、止まった割合が上がる。
  test.each(["requirements_written", "design_written", "mockup_returned"])(
    "leaves out the pause that waits for the approval (%s)",
    (reason) => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { result: "succeeded" });
      addChange("item-a", "run-1", {
        from: "running",
        to: "paused",
        at: INSIDE,
        reason,
        actor: "factory",
      });

      expect(countedRuns()).toEqual([startedRun("succeeded", false)]);
    },
  );

  test("keeps a run that the factory also paused for another reason", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded" });
    for (const reason of ["design_written", "factory_stopped"]) {
      addChange("item-a", "run-1", {
        from: "running",
        to: "paused",
        at: INSIDE,
        reason,
        actor: "factory",
      });
    }

    expect(countedRuns()).toEqual([startedRun("succeeded", true)]);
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

  test("adds up the cost of the runs started in the period by kind and source", () => {
    addItem("item-a");
    addItem("item-b", "investigation", "audit");
    addItem("item-c", "setup");
    addRun("run-1", "item-a", INSIDE, { result: "failed", costUsd: 1 });
    addRun("run-2", "item-a", LATER, { costUsd: 2 });
    addRun("run-3", "item-b", INSIDE, { result: "succeeded", costUsd: 4 });
    addRun("run-4", "item-c", INSIDE, { result: "succeeded", costUsd: 8 });
    addRun("run-5", "item-a", OUTSIDE, { result: "succeeded", costUsd: 16 });

    expect(read().spending).toEqual([
      { kind: "feature", source: "ui", costUsd: 3 },
      { kind: "investigation", source: "audit", costUsd: 4 },
      { kind: "setup", source: "ui", costUsd: 8 },
    ]);
  });

  test.each(["kind", "source"] as const)(
    "refuses an unknown %s of the item when it adds up the cost",
    (column) => {
      addItem("item-a");
      addRun("run-1", "item-a", INSIDE, { costUsd: 1 });
      db.update(workItems)
        .set({ [column]: "epic" })
        .run();

      expect(() => read()).toThrow(
        `Invalid work item row: ${column} invalid_value`,
      );
    },
  );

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

  test("refuses an unknown CI result after the merge", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    db.run(sql`UPDATE runs SET post_merge_ci = 'nope' WHERE id = 'run-1'`);
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: INSIDE,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(() => read()).toThrow(
      "Invalid run row run-1: postMergeCi invalid_value",
    );
  });

  test("refuses an unknown run result", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE);
    db.run(sql`UPDATE runs SET result = 'nope' WHERE id = 'run-1'`);

    expect(() => read()).toThrow("Invalid run row run-1: result invalid_value");
  });
});

// 変更の要約。足した行の数で見分ける。
function summary(addedLines: number): ChangeSummary {
  return {
    fileCount: 1,
    addedLines,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: null,
    flags: [{ kind: "ci_files", count: 1 }],
  };
}

describe("the change summary of a pull request", () => {
  beforeEach(() => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });
  });

  // PR を作った実行を指す、修正の実行。
  function addRevision(
    id: string,
    startedAt: Date,
    changes: RunChanges = {},
    originRunId = "run-1",
  ) {
    addRun(id, "item-a", startedAt, { result: "succeeded", ...changes });
    db.update(runs).set({ originRunId }).where(eq(runs.id, id)).run();
  }

  function summaries() {
    return read().pullRequests.map(
      (pr) => pr.changeSummary?.addedLines ?? null,
    );
  }

  test("is the summary of the run that created the pull request", () => {
    db.update(runs)
      .set({ changeSummary: JSON.stringify(summary(10)) })
      .where(eq(runs.id, "run-1"))
      .run();

    expect(summaries()).toEqual([10]);
  });

  test("is the summary of the newest revision run that has one", () => {
    db.update(runs)
      .set({ changeSummary: JSON.stringify(summary(10)) })
      .where(eq(runs.id, "run-1"))
      .run();
    addRevision("run-2", CREATED_AT, { changeSummary: summary(20) });
    addRevision("run-3", LATER, { changeSummary: summary(30) });

    expect(summaries()).toEqual([30]);
  });

  test("skips a newer run that has no summary", () => {
    db.update(runs)
      .set({ changeSummary: JSON.stringify(summary(10)) })
      .where(eq(runs.id, "run-1"))
      .run();
    addRevision("run-2", LATER);

    expect(summaries()).toEqual([10]);
  });

  test("does not take the summary of a revision run of another pull request", () => {
    addRun("run-other", "item-a", CREATED_AT, { result: "succeeded" });
    addRevision("run-2", LATER, { changeSummary: summary(20) }, "run-other");

    expect(summaries()).toEqual([null]);
  });

  test("has no summary for a pull request whose runs recorded none", () => {
    expect(summaries()).toEqual([null]);
  });

  test("has no summary when the newest one cannot be read back", () => {
    db.run(sql`UPDATE runs SET change_summary = 'nope' WHERE id = 'run-1'`);

    expect(summaries()).toEqual([null]);
  });

  test("does not fall back to an older summary when the newest one cannot be read back", () => {
    db.update(runs)
      .set({ changeSummary: JSON.stringify(summary(10)) })
      .where(eq(runs.id, "run-1"))
      .run();
    addRevision("run-2", LATER);
    db.run(sql`UPDATE runs SET change_summary = 'nope' WHERE id = 'run-2'`);

    expect(summaries()).toEqual([null]);
  });

  test("gives each pull request its own summary", () => {
    db.update(runs)
      .set({ changeSummary: JSON.stringify(summary(10)) })
      .where(eq(runs.id, "run-1"))
      .run();
    addRun("run-4", "item-a", INSIDE, { result: "succeeded", prNumber: 8 });
    db.update(runs)
      .set({ changeSummary: JSON.stringify(summary(40)) })
      .where(eq(runs.id, "run-4"))
      .run();
    addChange("item-a", "run-4", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(summaries()).toEqual([10, 40]);
  });
});

describe("after the merge", () => {
  function addMerged(changes: RunChanges) {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "succeeded",
      prNumber: 7,
      ...changes,
    });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });
  }

  function readOutcome() {
    const [outcome] = read().pullRequests;
    return { postMergeCi: outcome?.postMergeCi };
  }

  test("reads the CI result after the merge", () => {
    addMerged({ mergeCommitSha: "e".repeat(40) });
    db.run(sql`UPDATE runs SET post_merge_ci = 'failed' WHERE id = 'run-1'`);

    expect(readOutcome().postMergeCi).toBe("failed");
  });

  test("puts the merge in the period of the time the merge was ingested", () => {
    addMerged({ mergeCommitSha: "e".repeat(40) });

    expect(
      read({ since: new Date("2026-12-04T00:00:01.000Z"), until: null })
        .pullRequests,
    ).toEqual([]);
  });
});

describe("change requests", () => {
  function addRequest(
    id: string,
    originRunId: string,
    columns: {
      readonly runId?: string;
      readonly withdrawnAt?: Date;
    } = {},
  ) {
    db.insert(changeRequests)
      .values({
        id,
        workItemId: "item-a",
        originRunId,
        requestedAt: INSIDE,
        runId: columns.runId ?? null,
        withdrawnAt: columns.withdrawnAt ?? null,
      })
      .run();
  }

  // タスクの PR を、実行がマージか閉じるかで終える。
  function endPullRequest(
    runId: string,
    reason: "pr_merged" | "pr_closed",
    at: Date = LATER,
  ) {
    addChange("item-a", runId, {
      from: "in_review",
      to: reason === "pr_merged" ? "done" : "canceled",
      at,
      reason,
      actor: "factory",
    });
  }

  function countsByRun() {
    return read().pullRequests.map((pr) => [
      pr.runId,
      pr.humanChangeRequestCount,
    ]);
  }

  beforeEach(() => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded", prNumber: 7 });
  });

  test("counts the requests that started a run on a merged pull request", () => {
    addRun("run-2", "item-a", LATER);
    addRun("run-3", "item-a", LATER);
    addRequest("req-1", "run-1", { runId: "run-2" });
    addRequest("req-2", "run-1", { runId: "run-3" });
    endPullRequest("run-1", "pr_merged");

    expect(countsByRun()).toEqual([["run-1", 2]]);
  });

  // 修正の実行を足し、依頼で始めたことにして、確認待ちへ戻した履歴を書く。
  function endedRevision(
    runId: string,
    changes: RunChanges,
    reason: string | null,
  ) {
    addRun(runId, "item-a", LATER, changes);
    addRequest(`req-of-${runId}`, "run-1", { runId });
    if (reason !== null) {
      addChange("item-a", runId, {
        from: "running",
        to: "in_review",
        at: LATER,
        reason,
        actor: reason === "cancel" ? "human" : "factory",
      });
    }
    endPullRequest("run-1", "pr_merged");
  }

  test.each([
    ["pushed commits", { result: "succeeded" }, "pr_updated"],
    ["failed", { result: "failed", failureKind: "no_commits" }, "no_commits"],
    ["declined", { result: "succeeded" }, "request_declined"],
    ["was canceled by the person", { result: "canceled" }, "cancel"],
    ["is still running", { result: "running" }, null],
  ] as const)("counts a request whose run %s", (_case, changes, reason) => {
    endedRevision("run-2", changes, reason);

    expect(countsByRun()).toEqual([["run-1", 1]]);
  });

  test("does not count a request whose run ended as answered", () => {
    endedRevision("run-2", { result: "succeeded" }, "request_answered");

    expect(countsByRun()).toEqual([["run-1", 0]]);
  });

  test("does not count a request whose run was canceled because the pull request ended", () => {
    endedRevision("run-2", { result: "canceled" }, null);

    expect(countsByRun()).toEqual([["run-1", 0]]);
  });

  test("counts the other requests when one of them was answered", () => {
    endedRevision("run-2", { result: "succeeded" }, "request_answered");
    addRun("run-3", "item-a", LATER, { result: "succeeded" });
    addRequest("req-3", "run-1", { runId: "run-3" });

    expect(countsByRun()).toEqual([["run-1", 1]]);
  });

  // 依頼に、種別だけを決めた中身を足す。
  function addEntries(requestId: string, ...kinds: string[]) {
    kinds.forEach((kind, position) => {
      db.insert(changeRequestEntries)
        .values({
          id: `entry-${position}-of-${requestId}`,
          changeRequestId: requestId,
          position,
          kind,
          body: "Resolve.",
        })
        .run();
    });
  }

  describe("a request that the factory queued by itself", () => {
    function startedWith(...kinds: string[]) {
      addRun("run-2", "item-a", LATER);
      addRequest("req-1", "run-1", { runId: "run-2" });
      addEntries("req-1", ...kinds);
      endPullRequest("run-1", "pr_merged");
    }

    test("does not count a request that holds only auto_conflict entries", () => {
      startedWith("auto_conflict");

      expect(countsByRun()).toEqual([["run-1", 0]]);
    });

    test.each([
      ["a typed entry", ["auto_conflict", "screen"]],
      [
        "an entry that a human asked to resolve the conflict",
        ["auto_conflict", "conflict"],
      ],
      ["a comment of GitHub", ["auto_conflict", "issue_comment"]],
    ])("counts a request that holds %s next to it", (_case, kinds) => {
      startedWith(...kinds);

      expect(countsByRun()).toEqual([["run-1", 1]]);
    });

    test.each(["conflict", "screen", "issue_comment"])(
      "counts a request that holds only a %s entry",
      (kind) => {
        startedWith(kind);

        expect(countsByRun()).toEqual([["run-1", 1]]);
      },
    );

    test("counts the other requests when one of them was queued by the factory", () => {
      startedWith("auto_conflict");
      addRun("run-3", "item-a", LATER);
      addRequest("req-3", "run-1", { runId: "run-3" });
      addEntries("req-3", "screen");

      expect(countsByRun()).toEqual([["run-1", 1]]);
    });
  });

  describe("a request that holds findings of the review of the factory", () => {
    function startedWith(...kinds: string[]) {
      addRun("run-2", "item-a", LATER);
      addRequest("req-1", "run-1", { runId: "run-2" });
      addEntries("req-1", ...kinds);
      endPullRequest("run-1", "pr_merged");
    }

    function findingRevisions() {
      return read().pullRequests.map((pr) => [
        pr.runId,
        pr.findingRevisionCount,
      ]);
    }

    test("does not count a request that holds only findings as a request of a human", () => {
      startedWith("review_finding", "review_finding");

      expect(countsByRun()).toEqual([["run-1", 0]]);
    });

    test("does not count a request that holds findings and an entry that the factory queued", () => {
      startedWith("review_finding", "auto_conflict");

      expect(countsByRun()).toEqual([["run-1", 0]]);
    });

    test.each(["screen", "conflict", "issue_comment"])(
      "counts a request that holds a %s entry next to the findings",
      (kind) => {
        startedWith("review_finding", kind);

        expect(countsByRun()).toEqual([["run-1", 1]]);
      },
    );

    test("counts the request as a revision of findings, once", () => {
      startedWith("review_finding", "review_finding");

      expect(findingRevisions()).toEqual([["run-1", 1]]);
    });

    test("counts a request that holds a typed entry next to the findings in both", () => {
      startedWith("review_finding", "screen");

      expect(findingRevisions()).toEqual([["run-1", 1]]);
    });

    test("does not count a request without findings as a revision of findings", () => {
      startedWith("screen");

      expect(findingRevisions()).toEqual([["run-1", 0]]);
    });

    test("does not count a request whose run ended as answered", () => {
      addRun("run-2", "item-a", LATER, { result: "succeeded" });
      addRequest("req-1", "run-1", { runId: "run-2" });
      addEntries("req-1", "review_finding");
      addChange("item-a", "run-2", {
        from: "running",
        to: "in_review",
        at: LATER,
        reason: "request_answered",
        actor: "factory",
      });
      endPullRequest("run-1", "pr_merged");

      expect(findingRevisions()).toEqual([["run-1", 0]]);
    });

    test("does not count a request that has not started a run", () => {
      addRequest("req-1", "run-1");
      addEntries("req-1", "review_finding");
      endPullRequest("run-1", "pr_merged");

      expect(findingRevisions()).toEqual([["run-1", 0]]);
    });
  });

  test("counts the requests that started a run on a closed pull request", () => {
    addRun("run-2", "item-a", LATER);
    addRequest("req-1", "run-1", { runId: "run-2" });
    endPullRequest("run-1", "pr_closed");

    expect(countsByRun()).toEqual([["run-1", 1]]);
  });

  test("has no requests for a pull request nobody asked to change", () => {
    endPullRequest("run-1", "pr_merged");

    expect(countsByRun()).toEqual([["run-1", 0]]);
  });

  test("does not count a request that has not started a run", () => {
    addRequest("req-1", "run-1");
    endPullRequest("run-1", "pr_merged");

    expect(countsByRun()).toEqual([["run-1", 0]]);
  });

  test("counts only the started request when another one is still waiting", () => {
    addRun("run-2", "item-a", LATER);
    addRequest("req-1", "run-1", { runId: "run-2" });
    addRequest("req-2", "run-1");
    endPullRequest("run-1", "pr_merged");

    expect(countsByRun()).toEqual([["run-1", 1]]);
  });

  test("does not count a withdrawn request that has not started a run", () => {
    addRequest("req-1", "run-1", { withdrawnAt: LATER });
    endPullRequest("run-1", "pr_merged");

    expect(countsByRun()).toEqual([["run-1", 0]]);
  });

  test("counts a withdrawn request that had started a run", () => {
    addRun("run-2", "item-a", LATER);
    addRequest("req-1", "run-1", { runId: "run-2", withdrawnAt: LATER });
    endPullRequest("run-1", "pr_merged");

    expect(countsByRun()).toEqual([["run-1", 1]]);
  });

  // 同じタスクの、PR を作った2つの実行に、それぞれの依頼を結ぶ。依頼で始めた実行は、数える先を変えない。
  test("counts the requests for the run that made each pull request", () => {
    addRun("run-2", "item-a", LATER, { result: "succeeded", prNumber: 8 });
    addRun("run-3", "item-a", LATER);
    addRun("run-4", "item-a", LATER);
    addRun("run-5", "item-a", LATER);
    addRequest("req-1", "run-1", { runId: "run-3" });
    addRequest("req-2", "run-1", { runId: "run-4" });
    addRequest("req-3", "run-2", { runId: "run-5" });
    endPullRequest("run-1", "pr_closed", INSIDE);
    endPullRequest("run-2", "pr_merged");

    expect(countsByRun()).toEqual([
      ["run-1", 2],
      ["run-2", 1],
    ]);
  });

  test("does not count the requests of a pull request outside the period", () => {
    addRun("run-2", "item-a", LATER);
    addRequest("req-1", "run-1", { runId: "run-2" });
    endPullRequest("run-1", "pr_merged", OUTSIDE);

    expect(countsByRun()).toEqual([]);
  });
});

describe("input that a person gave to a stopped run", () => {
  // 止まった実行の止まりを足す。続きの実行を指せば、続けたもの。指さなければ、答えただけか、まだ答えていないもの。
  function addStop(
    id: string,
    runId: string,
    continuationRunId: string | null,
  ) {
    db.insert(inputRequests)
      .values({
        id,
        workItemId: "item-a",
        runId,
        failureKind: "checks_failed",
        facts: "{}",
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: INSIDE,
        note: null,
        answeredAt: continuationRunId === null ? null : INSIDE,
        continuationRunId,
        closedAt: null,
      })
      .run();
  }

  // 実行を、連なりの最初の実行(`run-1`)の続きにする。
  function continueFrom(runId: string, rootId = "run-1") {
    db.update(runs)
      .set({ continuesRunId: rootId })
      .where(eq(runs.id, runId))
      .run();
  }

  function endPullRequest(runId: string) {
    addChange("item-a", runId, {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });
  }

  function inputCounts() {
    return read().pullRequests.map((pr) => [pr.runId, pr.humanInputCount]);
  }

  beforeEach(() => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "failed" });
    addRun("run-2", "item-a", LATER, { result: "succeeded", prNumber: 7 });
    continueFrom("run-2");
  });

  test("counts the stop that the pull request run went on from", () => {
    addStop("stop-1", "run-1", "run-2");
    endPullRequest("run-2");

    expect(inputCounts()).toEqual([["run-2", 1]]);
  });

  test("counts every stop of the chain that led to the pull request", () => {
    addRun("run-3", "item-a", LATER, { result: "succeeded", prNumber: 7 });
    continueFrom("run-3");
    addStop("stop-1", "run-1", "run-2");
    addStop("stop-2", "run-2", "run-3");
    endPullRequest("run-3");

    expect(inputCounts()).toEqual([["run-3", 2]]);
  });

  test("does not count a stop that was answered without starting a run", () => {
    addStop("stop-1", "run-1", null);
    endPullRequest("run-2");

    expect(inputCounts()).toEqual([["run-2", 0]]);
  });

  test("does not count a pull request that never stopped", () => {
    addRun("run-4", "item-a", LATER, { result: "succeeded", prNumber: 8 });
    endPullRequest("run-4");

    expect(inputCounts()).toEqual([["run-4", 0]]);
  });

  test("does not count the revision run of the pull request as a continuation", () => {
    addRun("run-5", "item-a", LATER, { result: "succeeded" });
    db.update(runs)
      .set({ continuesRunId: "run-1", originRunId: "run-2" })
      .where(eq(runs.id, "run-5"))
      .run();
    addStop("stop-1", "run-1", "run-2");
    endPullRequest("run-2");

    expect(inputCounts()).toEqual([["run-2", 1]]);
  });
});

describe("work items of the setup kind", () => {
  // 初期設定のタスクと、ふつうのタスクに、同じ出来事を足す。数字に入るのは、ふつうのタスクの分だけである。
  function addBoth() {
    addItem("item-a");
    addItem("item-setup", "setup");
  }

  test("leaves the pull requests of a setup item out", () => {
    addBoth();
    for (const [run, item] of [
      ["run-a", "item-a"],
      ["run-setup", "item-setup"],
    ] as const) {
      addRun(run, item, INSIDE, { result: "succeeded", prNumber: 7 });
      addChange(item, run, {
        from: "in_review",
        to: "done",
        at: LATER,
        reason: "pr_merged",
        actor: "factory",
      });
    }

    expect(read().pullRequests.map((pr) => pr.runId)).toEqual(["run-a"]);
  });

  test("leaves the started runs of a setup item out", () => {
    addBoth();
    addRun("run-a", "item-a", INSIDE, { result: "succeeded" });
    addRun("run-setup", "item-setup", INSIDE, { result: "paused" });

    expect(countedRuns()).toEqual([startedRun("succeeded", false)]);
  });

  test("leaves the run that ended for a redo of its design out of the started runs", () => {
    addItem("item-a");
    addRun("run-a", "item-a", INSIDE, { result: "canceled" });
    addRun("run-b", "item-a", INSIDE, { result: "paused" });
    db.insert(designRedos)
      .values({
        runId: "run-b",
        previousRunId: "run-a",
        note: "Keep the API",
        createdAt: INSIDE,
      })
      .run();

    expect(countedRuns()).toEqual([startedRun("paused", false)]);
  });

  test("leaves the run that ended for a redo of its requirements out of the started runs", () => {
    addItem("item-a");
    addRun("run-a", "item-a", INSIDE, { result: "canceled" });
    addRun("run-b", "item-a", INSIDE, { result: "paused" });
    db.insert(requirementsRedos)
      .values({
        runId: "run-b",
        previousRunId: "run-a",
        note: "Include the empty state",
        createdAt: INSIDE,
      })
      .run();

    expect(countedRuns()).toEqual([startedRun("paused", false)]);
  });

  test("does not count the pause that the factory made for a setup item as a stop", () => {
    addBoth();
    addRun("run-a", "item-a", INSIDE, { result: "succeeded" });
    addRun("run-setup", "item-setup", INSIDE, { result: "paused" });
    addChange("item-setup", "run-setup", {
      from: "running",
      to: "paused",
      at: INSIDE,
      reason: "usage_limit",
      actor: "factory",
    });

    expect(countedRuns()).toEqual([startedRun("succeeded", false)]);
  });

  test("leaves the retries of a setup item out", () => {
    addBoth();
    for (const item of ["item-a", "item-setup"]) {
      addChange(item, null, {
        from: "failed",
        to: "todo",
        at: INSIDE,
        reason: "retry",
        actor: "human",
      });
    }

    expect(read().retryCount).toBe(1);
  });

  test("leaves the runs of a merged setup item out of the cost of the merges", () => {
    addBoth();
    addRun("run-setup", "item-setup", INSIDE, {
      result: "succeeded",
      prNumber: 7,
      costUsd: 9,
      activeMs: 9000,
    });
    addChange("item-setup", "run-setup", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });

    expect(read().mergedItemRuns).toEqual([]);
  });
});

describe("work items of the investigation kind", () => {
  // 調査のタスクと、ふつうのタスクに、同じ出来事を足す。数字に入るのは、ふつうのタスクの分だけである。
  function addBoth() {
    addItem("item-a");
    addItem("item-investigation", "investigation");
  }

  test("leaves the started runs of an investigation out", () => {
    addBoth();
    addRun("run-a", "item-a", INSIDE, { result: "succeeded" });
    addRun("run-investigation", "item-investigation", INSIDE, {
      result: "failed",
    });

    expect(countedRuns()).toEqual([startedRun("succeeded", false)]);
  });

  test("leaves the retries of an investigation out", () => {
    addBoth();
    for (const item of ["item-a", "item-investigation"]) {
      addChange(item, null, {
        from: "failed",
        to: "todo",
        at: INSIDE,
        reason: "retry",
        actor: "human",
      });
    }

    expect(read().retryCount).toBe(1);
  });

  test("leaves the retries from a reported result out", () => {
    addBoth();
    addChange("item-investigation", null, {
      from: "reported",
      to: "todo",
      at: INSIDE,
      reason: "retry",
      actor: "human",
    });

    expect(read().retryCount).toBe(0);
  });
});

// ファクトリーが足した監査(追加元が `audit`)は、調査のタスクなので、人が頼んだ作業の数字に入らない。
describe("an audit that the factory added", () => {
  function addAudit() {
    createSqliteWorkItemRepository(db).add({
      id: "item-audit",
      source: "audit",
      title: "Audit of a pull request",
      kind: "investigation",
      description: "",
      productId: null,
      repository: null,
      status: "todo",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    addRun("run-audit", "item-audit", INSIDE, { result: "succeeded" });
    addChange("item-audit", "run-audit", {
      from: "reported",
      to: "done",
      at: INSIDE,
      reason: "confirmed",
      actor: "human",
    });
    addChange("item-audit", null, {
      from: "failed",
      to: "todo",
      at: INSIDE,
      reason: "retry",
      actor: "human",
    });
  }

  test("is left out of the runs and the retries", () => {
    addAudit();

    expect(read()).toMatchObject({ startedRuns: [], retryCount: 0 });
  });

  test("is left out of the pull requests and the merged items", () => {
    addAudit();

    expect(read()).toMatchObject({ pullRequests: [], mergedItemRuns: [] });
  });
});

describe("bugs found after a merge", () => {
  function addMergedItem(id: string, runId: string) {
    addItem(id);
    addRun(runId, id, INSIDE, { result: "succeeded", prNumber: 7 });
    addChange(id, runId, {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });
  }

  function addBug(id: string, causedBy: string | null) {
    createSqliteWorkItemRepository(db).add({
      id,
      source: "ui",
      title: `Title of ${id}`,
      kind: "bug",
      description: "",
      productId: null,
      repository: null,
      status: "todo",
      causedBy,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  }

  function laterDefects(): (boolean | undefined)[] {
    return read().pullRequests.map((outcome) => outcome.hasLaterDefect);
  }

  test("reads that no bug points at a merged item", () => {
    addMergedItem("item-a", "run-1");

    expect(laterDefects()).toEqual([false]);
  });

  test("reads that a bug points at a merged item", () => {
    addMergedItem("item-a", "run-1");
    addBug("bug-a", "item-a");

    expect(laterDefects()).toEqual([true]);
  });

  test("reads that only the item that a bug points at has one", () => {
    addMergedItem("item-a", "run-1");
    addMergedItem("item-b", "run-2");
    addBug("bug-b", "item-b");

    expect(laterDefects()).toEqual([false, true]);
  });

  test("counts a bug that was deleted", () => {
    addMergedItem("item-a", "run-1");
    addBug("bug-a", "item-a");
    createSqliteWorkItemRepository(db).markDeleted("bug-a", INSIDE);

    expect(laterDefects()).toEqual([true]);
  });

  test("does not count a bug that was purged", () => {
    addMergedItem("item-a", "run-1");
    addBug("bug-a", "item-a");
    const repository = createSqliteWorkItemRepository(db);
    repository.markDeleted("bug-a", CREATED_AT);
    repository.purgeDeletedBefore(INSIDE.getTime(), INSIDE.getTime());

    expect(laterDefects()).toEqual([false]);
  });

  test("counts an item once however many bugs point at it", () => {
    addMergedItem("item-a", "run-1");
    addBug("bug-a", "item-a");
    addBug("bug-b", "item-a");

    expect(laterDefects()).toEqual([true]);
  });
});

describe("the reviews", () => {
  const REPORT: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Looks fine",
    findings: [
      {
        path: null,
        line: null,
        label: "must",
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      },
      {
        path: "a.ts",
        line: 1,
        label: "q",
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "a".repeat(40),
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };

  test("reads the change summary a review run recorded", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, {
      result: "succeeded",
      reviewReport: REPORT,
      changeSummary: summary(70),
    });

    expect(read().reviews.map((review) => review.changeSummary)).toEqual([
      summary(70),
    ]);
  });

  test("has no change summary for a review run that recorded none", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, {
      result: "succeeded",
      reviewReport: REPORT,
    });

    expect(read().reviews.map((review) => review.changeSummary)).toEqual([
      null,
    ]);
  });

  test("has no change summary for a review run whose summary cannot be read back", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, {
      result: "succeeded",
      reviewReport: REPORT,
    });
    db.run(sql`UPDATE runs SET change_summary = 'nope' WHERE id = 'run-1'`);

    expect(read().reviews.map((review) => review.changeSummary)).toEqual([
      null,
    ]);
  });

  test("reads the review of a review item with its cost and findings", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, {
      result: "succeeded",
      costUsd: 1.25,
      activeMs: 300,
      reviewReport: REPORT,
    });

    expect(read().reviews).toEqual([
      {
        executed: true,
        costUsd: 1.25,
        activeMs: 300,
        findingLabels: ["must", "q"],
        mustDepths: ["unrecorded"],
        aspectReading: {
          aspects: null,
          findings: [
            { aspect: null, label: "must" },
            { aspect: null, label: "q" },
          ],
        },
        changeSummary: null,
      },
    ]);
  });

  // 同じタスク、同じ期間に、報告のある実行と並べる。報告の条件がなければ、費用 9 の実行も数える。
  test.each(["failed", "canceled"] as const)(
    "reads no review from a %s run without a report",
    (result) => {
      addItem("item-review", "review");
      addRun("run-without", "item-review", INSIDE, { result, costUsd: 9 });
      addRun("run-with", "item-review", LATER, {
        result: "succeeded",
        costUsd: 2,
        reviewReport: REPORT,
      });

      expect(read().reviews.map((review) => review.costUsd)).toEqual([2]);
    },
  );

  test("reads no review from a report that cannot be read back", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, { result: "succeeded" });
    db.run(sql`UPDATE runs SET review_report = 'nope' WHERE id = 'run-1'`);

    expect(read().reviews).toEqual([]);
  });

  test("reads no review from the items of the other flows", () => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, { result: "succeeded" });
    db.run(
      sql`UPDATE runs SET review_report = ${JSON.stringify(REPORT)} WHERE id = 'run-1'`,
    );

    expect(read().reviews).toEqual([]);
  });

  test("reads only the reviews started in the period", () => {
    addItem("item-review", "review");
    addRun("run-before", "item-review", CREATED_AT, { reviewReport: REPORT });
    addRun("run-inside", "item-review", INSIDE, {
      reviewReport: REPORT,
      costUsd: 2,
    });
    addRun("run-after", "item-review", OUTSIDE, { reviewReport: REPORT });

    expect(read().reviews.map((review) => review.costUsd)).toEqual([2]);
  });

  test("reads every run of a review item as a review of its own", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, { reviewReport: REPORT });
    addRun("run-2", "item-review", LATER, { reviewReport: REPORT });

    expect(read().reviews).toHaveLength(2);
  });

  test("leaves a review that stopped without findings to count", () => {
    addItem("item-review", "review");
    addRun("run-1", "item-review", INSIDE, {
      reviewReport: {
        ...REPORT,
        outcome: "stopped",
        stopReason: "setup failed",
        executed: false,
      },
    });

    expect(read().reviews.map((review) => review.findingLabels)).toEqual([
      null,
    ]);
  });
});

describe("the handed off findings", () => {
  const REPORT: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Looks fine",
    findings: [
      {
        path: null,
        line: null,
        label: "must",
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      },
      {
        path: "a.ts",
        line: 1,
        label: "q",
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "a".repeat(40),
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };

  beforeEach(() => {
    addItem("item-origin");
    addRun("run-origin", "item-origin", CREATED_AT, { result: "succeeded" });
    addItem("item-review", "review");
    addRun("run-review", "item-review", INSIDE, {
      result: "succeeded",
      reviewReport: REPORT,
    });
  });

  // 指摘を運ぶ依頼の中身を足す。`fixRunId` を渡すと、その実行で始めた依頼にする。
  function addFinding(
    requestId: string,
    columns: {
      readonly reviewRunId?: string | null;
      readonly index?: number;
      readonly label?: string;
      readonly requestedAt?: Date;
      readonly fixRunId?: string;
      readonly reply?: { readonly kind: string; readonly body: string };
    } = {},
  ) {
    const index = columns.index ?? 0;
    const entryId = `entry-${requestId}-${index}`;
    db.insert(changeRequests)
      .values({
        id: requestId,
        workItemId: "item-origin",
        originRunId: "run-origin",
        requestedAt: columns.requestedAt ?? INSIDE,
        runId: columns.fixRunId ?? null,
      })
      .onConflictDoNothing()
      .run();
    db.insert(changeRequestEntries)
      .values({
        id: entryId,
        changeRequestId: requestId,
        position: index,
        kind: "review_finding",
        body: "Fix it.",
        replyKind: columns.reply?.kind ?? null,
        replyBody: columns.reply?.body ?? null,
      })
      .run();
    db.insert(reviewFindingHandoffs)
      .values({
        entryId,
        reviewRunId:
          columns.reviewRunId === undefined
            ? "run-review"
            : columns.reviewRunId,
        findingIndex: index,
        reviewedHeadSha: "a".repeat(40),
        label: columns.label ?? "must",
        depth: null,
        title: "t",
      })
      .run();
  }

  function addFixRun(id: string, changes: RunChanges) {
    addRun(id, "item-origin", LATER, changes);
  }

  test("reads a finding with its label and the facts of its entry", () => {
    addFinding("req-1", { label: "imo" });

    expect(read().handedOffFindings).toEqual([
      {
        label: "imo",
        entries: [
          {
            requestId: "req-1",
            requestedAt: INSIDE,
            request: "queued",
            fixRun: null,
            reply: null,
          },
        ],
        originExists: true,
      },
    ]);
  });

  test("reads the fix run and the reply of a started request", () => {
    addFixRun("run-fix", { result: "succeeded", pushedSha: "b".repeat(40) });
    addFinding("req-1", {
      fixRunId: "run-fix",
      reply: { kind: "fix", body: "Fixed." },
    });

    expect(read().handedOffFindings[0]?.entries[0]).toMatchObject({
      request: "started",
      fixRun: { result: "succeeded", pushed: true },
      reply: { kind: "fix", body: "Fixed." },
    });
  });

  test("gathers the entries of a carried finding into one finding", () => {
    addFixRun("run-fix", { result: "failed" });
    addFinding("req-1", { fixRunId: "run-fix" });
    addFinding("req-2", { requestedAt: LATER });

    expect(
      read().handedOffFindings.map((finding) => finding.entries.length),
    ).toEqual([2]);
  });

  test("reads the findings of a review run as separate findings", () => {
    addFinding("req-1", { index: 0 });
    addFinding("req-1", { index: 1, label: "q" });

    expect(read().handedOffFindings.map((finding) => finding.label)).toEqual([
      "must",
      "q",
    ]);
  });

  test("reads only the findings of the reviews started in the period", () => {
    addRun("run-before", "item-review", CREATED_AT, { reviewReport: REPORT });
    addRun("run-after", "item-review", OUTSIDE, { reviewReport: REPORT });
    // 並んでいる依頼はタスクごとに1件までなので、ほかの2件は実行を始めた依頼にする。
    addFixRun("run-fix-1", { result: "failed" });
    addFixRun("run-fix-2", { result: "failed" });
    addFinding("req-1", { reviewRunId: "run-before", fixRunId: "run-fix-1" });
    addFinding("req-2", {
      reviewRunId: "run-after",
      label: "nits",
      fixRunId: "run-fix-2",
    });
    addFinding("req-3", { reviewRunId: "run-review", label: "imo" });

    expect(read().handedOffFindings.map((finding) => finding.label)).toEqual([
      "imo",
    ]);
  });

  test("leaves out a finding whose review run is gone", () => {
    addFinding("req-1", { reviewRunId: null });

    expect(read().handedOffFindings).toEqual([]);
  });

  test("reads a finding of a deleted origin item as one without an origin", () => {
    addFinding("req-1");
    db.run(
      sql`UPDATE work_items SET deleted_at = ${INSIDE.getTime()} WHERE id = 'item-origin'`,
    );

    expect(read().handedOffFindings[0]?.originExists).toBe(false);
  });

  test("reads nothing when no finding was handed off", () => {
    expect(read().handedOffFindings).toEqual([]);
  });

  test("throws for a label that is not known on a carried entry", () => {
    addFixRun("run-fix", { result: "failed" });
    addFinding("req-1", { fixRunId: "run-fix" });
    addFinding("req-2", { requestedAt: LATER });
    db.run(
      sql`UPDATE review_finding_handoffs SET label = 'other' WHERE entry_id = 'entry-req-2-0'`,
    );

    expect(() => read()).toThrow(
      "Invalid finding entry row entry-req-2-0: label invalid_value",
    );
  });

  test("throws for a label that is not known", () => {
    addFinding("req-1", { label: "other" });

    expect(() => read()).toThrow("label invalid_value");
  });
});

describe("the pre-PR reviews", () => {
  const HEAD = "a".repeat(40);
  const OTHER_HEAD = "b".repeat(40);

  function report(
    overrides: Partial<ReviewReport> = {},
    labels: readonly ReviewReport["findings"][number]["label"][] = [],
  ): ReviewReport {
    return {
      outcome: "reviewed",
      stopReason: null,
      summary: "Looks fine",
      findings: labels.map((label) => ({
        path: null,
        line: null,
        label,
        depth: null,
        aspect: null,
        title: "t",
        body: "b",
        checked: [],
      })),
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha: HEAD,
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated: false,
      ...overrides,
    };
  }

  // PR 前のレビューの記録を足す。報告を渡すと、レビューした記録になる。
  function addPrePr(
    runId: string,
    columns: {
      readonly headSha?: string;
      readonly outcome?: string;
      readonly reason?: string | null;
      readonly report?: string | null;
      readonly createdAt?: Date;
    } = {},
  ) {
    db.insert(prePrReviews)
      .values({
        runId,
        headSha: columns.headSha ?? HEAD,
        outcome: columns.outcome ?? "reviewed",
        reason: columns.reason ?? null,
        report:
          columns.report === undefined
            ? JSON.stringify(report({}, ["must"]))
            : columns.report,
        costUsd: 0.5,
        activeMs: 1000,
        outsideReadCount: 0,
        createdAt: columns.createdAt ?? INSIDE,
      })
      .run();
  }

  // PR を作った実行を足す。PR は、期間の中でマージされる。
  function addPullRequest(itemId: string, runId: string, prNumber: number) {
    addItem(itemId);
    addRun(runId, itemId, CREATED_AT, {
      result: "succeeded",
      prNumber,
      pushedSha: HEAD,
    });
    addChange(itemId, runId, {
      from: "in_review",
      to: "done",
      at: INSIDE,
      reason: "pr_merged",
      actor: "factory",
    });
  }

  describe("the records", () => {
    beforeEach(() => {
      addItem("item-a");
      addRun("run-a", "item-a", CREATED_AT, { result: "succeeded" });
    });

    test("reads a review with the labels and the cost", () => {
      addPrePr("run-a");

      expect(read().prePrReviews.records).toEqual([
        {
          outcome: "reviewed",
          costUsd: 0.5,
          findingLabels: ["must"],
          mustDepths: ["unrecorded"],
          aspectReading: {
            aspects: null,
            findings: [{ aspect: null, label: "must" }],
          },
        },
      ]);
    });

    test("reads a failure and a skip with their reasons", () => {
      addPrePr("run-a", {
        headSha: HEAD,
        outcome: "failed",
        reason: "no_report",
        report: null,
      });
      addPrePr("run-a", {
        headSha: OTHER_HEAD,
        outcome: "skipped",
        reason: "empty_diff",
        report: null,
        createdAt: LATER,
      });

      expect(read().prePrReviews.records).toEqual([
        { outcome: "failed", reason: "no_report" },
        { outcome: "skipped", reason: "empty_diff" },
      ]);
    });

    test("counts a report that cannot be read as a failure and does not log it", () => {
      addPrePr("run-a", { report: "{broken" });
      const logged = spyOn(console, "error").mockImplementation(() => {});

      const { records } = read().prePrReviews;
      logged.mockRestore();

      expect({ records, logged: logged.mock.calls.length }).toEqual({
        records: [{ outcome: "failed", reason: "unreadable_record" }],
        logged: 0,
      });
    });

    test("takes the records by the time they were made", () => {
      addPrePr("run-a", { headSha: "1".repeat(40), createdAt: CREATED_AT });
      addPrePr("run-a", { headSha: "2".repeat(40), createdAt: INSIDE });
      addPrePr("run-a", { headSha: "3".repeat(40), createdAt: OUTSIDE });

      expect(read().prePrReviews.records).toHaveLength(1);
    });

    test("reads the records of the implementation flow only", () => {
      addItem("item-setup", "setup");
      addRun("run-setup", "item-setup", CREATED_AT, { result: "succeeded" });
      addPrePr("run-setup");

      expect(read().prePrReviews.records).toEqual([]);
    });
  });

  describe("the review at a pull request", () => {
    test("reads the review of the head the pull request was made with", () => {
      addPullRequest("item-a", "run-a", 7);
      addPrePr("run-a");

      expect(read().prePrReviews.atPullRequests).toEqual([
        {
          runId: "run-a",
          record: {
            outcome: "reviewed",
            costUsd: 0.5,
            findingLabels: ["must"],
            mustDepths: ["unrecorded"],
            aspectReading: {
              aspects: null,
              findings: [{ aspect: null, label: "must" }],
            },
          },
        },
      ]);
    });

    test("reads a review of a head before the one that was pushed", () => {
      // PR 前のレビューの指摘を直してから push した実行は、レビューしたコミットの後のコミットを push する。
      addPullRequest("item-a", "run-a", 7);
      addPrePr("run-a", { headSha: OTHER_HEAD });

      expect(read().prePrReviews.atPullRequests).toEqual([
        {
          runId: "run-a",
          record: {
            outcome: "reviewed",
            costUsd: 0.5,
            findingLabels: ["must"],
            mustDepths: ["unrecorded"],
            aspectReading: {
              aspects: null,
              findings: [{ aspect: null, label: "must" }],
            },
          },
        },
      ]);
    });

    test("reads all the reviews of the run in the order they were made", () => {
      addPullRequest("item-a", "run-a", 7);
      addPrePr("run-a", { headSha: HEAD, createdAt: LATER });
      addPrePr("run-a", {
        headSha: OTHER_HEAD,
        report: JSON.stringify(report({}, ["imo"])),
        createdAt: INSIDE,
      });

      expect(
        read().prePrReviews.atPullRequests.map((one) => one.record),
      ).toEqual([
        {
          outcome: "reviewed",
          costUsd: 0.5,
          findingLabels: ["imo"],
          mustDepths: [],
          aspectReading: {
            aspects: null,
            findings: [{ aspect: null, label: "imo" }],
          },
        },
        {
          outcome: "reviewed",
          costUsd: 0.5,
          findingLabels: ["must"],
          mustDepths: ["unrecorded"],
          aspectReading: {
            aspects: null,
            findings: [{ aspect: null, label: "must" }],
          },
        },
      ]);
    });

    test("leaves out the reviews of another run", () => {
      addPullRequest("item-a", "run-a", 7);
      addItem("item-b");
      addRun("run-b", "item-b", CREATED_AT, { result: "failed" });
      addPrePr("run-b");

      expect(read().prePrReviews.atPullRequests).toEqual([]);
    });

    test("reads a skip of the head that was pushed", () => {
      addPullRequest("item-a", "run-a", 7);
      addPrePr("run-a", {
        outcome: "skipped",
        reason: "time_short",
        report: null,
      });

      expect(
        read().prePrReviews.atPullRequests.map((one) => one.record),
      ).toEqual([{ outcome: "skipped", reason: "time_short" }]);
    });

    test("reads nothing for a pull request that was not merged or closed in the period", () => {
      addPullRequest("item-a", "run-a", 7);
      addPrePr("run-a");

      expect(
        read({ since: LATER, until: OUTSIDE }).prePrReviews.atPullRequests,
      ).toEqual([]);
    });
  });

  describe("the pairs with the review after the pull request", () => {
    beforeEach(() => {
      addPullRequest("item-origin", "run-origin", 7);
      addPrePr("run-origin");
      addItem("item-review", "review");
      db.insert(githubPullRequests)
        .values({
          githubNodeId: "pr-node",
          repositoryFullName: "Acme/Web",
          repositoryGithubId: "repo-1",
          number: 7,
          url: "https://github.com/acme/web/pull/7",
          trigger: "label",
          disposition: "added",
          workItemId: "item-review",
          decidedAt: CREATED_AT,
        })
        .run();
    });

    // PR 後のレビューの実行を足す。
    function addPostReview(
      id: string,
      columns: {
        readonly headSha?: string;
        readonly startedAt?: Date;
        readonly report?: ReviewReport;
      } = {},
    ) {
      addRun(id, "item-review", columns.startedAt ?? INSIDE, {
        result: "succeeded",
        reviewReport: columns.report ?? report({}, ["imo", "must"]),
      });
      db.insert(pullRequestReviews)
        .values({
          id: `review-${id}`,
          githubNodeId: "pr-node",
          runId: id,
          headSha: columns.headSha ?? HEAD,
          viewerLogin: "viewer",
          configSha: "c".repeat(40),
          mode: "read_only",
          trigger: "label",
          createdAt: columns.startedAt ?? INSIDE,
        })
        .run();
    }

    test("pairs the labels of the two reviews of the same head", () => {
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["imo", "must"] },
      ]);
    });

    test("pairs a review of the pushed head after the pre-PR review was fixed", () => {
      // PR 前のレビューは、直す前のコミットを読み、PR 後のレビューは、直した後に push したコミットを読む。
      db.run(sql`UPDATE pre_pr_reviews SET head_sha = ${OTHER_HEAD}`);
      addPostReview("run-post", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["nits"] },
      ]);
    });

    test("pairs the labels of all the pre-PR reviews of the run", () => {
      db.run(sql`UPDATE pre_pr_reviews SET head_sha = ${OTHER_HEAD}`);
      addPrePr("run-origin", {
        report: JSON.stringify(report({}, ["imo"])),
        createdAt: LATER,
      });
      addPostReview("run-post", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must", "imo"], post: ["nits"] },
      ]);
    });

    test("pairs null when an earlier pre-PR review cannot be read and none saw a must", () => {
      db.run(
        sql`UPDATE pre_pr_reviews SET head_sha = ${OTHER_HEAD}, report = '{broken'`,
      );
      addPrePr("run-origin", {
        report: JSON.stringify(report({}, ["nits"])),
        createdAt: LATER,
      });
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([
        { pre: null, post: ["imo", "must"] },
      ]);
    });

    test("leaves out a pull request whose last pre-PR review did not review", () => {
      db.run(sql`UPDATE pre_pr_reviews SET head_sha = ${OTHER_HEAD}`);
      addPrePr("run-origin", {
        outcome: "failed",
        reason: "agent_error",
        report: null,
        createdAt: LATER,
      });
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("takes an older run that made the pull request when the newer one did not review", () => {
      addItem("item-again");
      addRun("run-again", "item-again", INSIDE, {
        result: "succeeded",
        prNumber: 7,
        pushedSha: HEAD,
      });
      addPrePr("run-again", {
        outcome: "skipped",
        reason: "empty_diff",
        report: null,
      });
      addPostReview("run-post", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["nits"] },
      ]);
    });

    test("takes an older run that made the pull request when the newer one has no pre-PR review", () => {
      addItem("item-again");
      addRun("run-again", "item-again", INSIDE, {
        result: "succeeded",
        prNumber: 7,
        pushedSha: HEAD,
      });
      addPostReview("run-post", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["nits"] },
      ]);
    });

    test("leaves out a pull request whose newer run's last pre-PR record cannot be read, not taking an older run", () => {
      addItem("item-again");
      addRun("run-again", "item-again", INSIDE, {
        result: "succeeded",
        prNumber: 7,
        pushedSha: HEAD,
      });
      addPrePr("run-again", { report: "{broken" });
      addPostReview("run-post", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a review of another head", () => {
      addPostReview("run-post", { headSha: OTHER_HEAD });

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("takes the first review of the head and not the ones after it", () => {
      addPostReview("run-first", {
        startedAt: INSIDE,
        report: report({}, ["nits"]),
      });
      addPostReview("run-second", {
        startedAt: LATER,
        report: report({}, ["must"]),
      });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["nits"] },
      ]);
    });

    test("takes the smaller id as the first review of two that began at the same time", () => {
      addPostReview("run-b", { report: report({}, ["must"]) });
      addPostReview("run-a", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["nits"] },
      ]);
    });

    test("takes the first review that left a report when an earlier run left none", () => {
      addRun("run-failed", "item-review", CREATED_AT, { result: "failed" });
      db.insert(pullRequestReviews)
        .values({
          id: "review-run-failed",
          githubNodeId: "pr-node",
          runId: "run-failed",
          headSha: HEAD,
          viewerLogin: "viewer",
          configSha: "c".repeat(40),
          mode: "read_only",
          trigger: "label",
          createdAt: CREATED_AT,
        })
        .run();
      addPostReview("run-post", { report: report({}, ["nits"]) });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: ["nits"] },
      ]);
    });

    test("pairs a run that has no id of the repository by the name and the number only", () => {
      db.update(runs)
        .set({ repositoryId: null })
        .where(eq(runs.id, "run-origin"))
        .run();
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toHaveLength(1);
    });

    test("takes the first review even when it began before the period", () => {
      addPostReview("run-first", {
        startedAt: CREATED_AT,
        report: report({}, ["nits"]),
      });
      addPostReview("run-second", { startedAt: INSIDE });

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("pairs a first review that cannot tell its findings with null", () => {
      addPostReview("run-post", {
        report: report({ unstructured: true }),
      });

      expect(read().prePrReviews.pairs).toEqual([
        { pre: ["must"], post: null },
      ]);
    });

    test("leaves out a review that began outside the period", () => {
      addPostReview("run-post", { startedAt: OUTSIDE });

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a pull request whose pre-PR review did not review", () => {
      db.run(
        sql`UPDATE pre_pr_reviews SET outcome = 'skipped', reason = 'empty_diff', report = NULL`,
      );
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a pull request whose pre-PR review cannot be read", () => {
      db.run(sql`UPDATE pre_pr_reviews SET report = '{broken'`);
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a review whose report cannot be read", () => {
      addPostReview("run-post");
      db.run(
        sql`UPDATE runs SET review_report = '{broken' WHERE id = 'run-post'`,
      );

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a pull request of another repository", () => {
      db.run(
        sql`UPDATE github_pull_requests SET repository_full_name = 'acme/api'`,
      );
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a pull request of another number", () => {
      db.run(sql`UPDATE github_pull_requests SET number = 8`);
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("leaves out a run that has the id of another repository", () => {
      db.update(runs)
        .set({ repositoryId: "repo-2" })
        .where(eq(runs.id, "run-origin"))
        .run();
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("pairs a run that has the same id of the repository", () => {
      db.update(runs)
        .set({ repositoryId: "repo-1" })
        .where(eq(runs.id, "run-origin"))
        .run();
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toHaveLength(1);
    });

    test("leaves out a fix run that has the number of the pull request", () => {
      db.update(runs)
        .set({ originRunId: "run-origin" })
        .where(eq(runs.id, "run-origin"))
        .run();
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toEqual([]);
    });

    test("pairs a review once when two runs made the same pull request at the same head", () => {
      addItem("item-again");
      addRun("run-again", "item-again", INSIDE, {
        result: "succeeded",
        prNumber: 7,
        pushedSha: HEAD,
      });
      addPrePr("run-again");
      addPostReview("run-post");

      expect(read().prePrReviews.pairs).toHaveLength(1);
    });

    test("leaves out a review of the flow other than the review", () => {
      addPostReview("run-post");
      db.run(
        sql`UPDATE work_items SET kind = 'feature' WHERE id = 'item-review'`,
      );

      expect(read().prePrReviews.pairs).toEqual([]);
    });
  });
});

// 接続が準備した文を、すべて控える。
function sqlTexts<T>(run: () => T): {
  readonly result: T;
  readonly texts: string[];
} {
  const texts: string[] = [];
  const client = db.$client;
  const prepare = client.prepare.bind(client);
  const query = client.query.bind(client);
  // oxlint-disable-next-line typescript/no-explicit-any -- 文を控えるために、接続の関数を差し替える
  const patched: any = client;
  patched.prepare = (text: string) => {
    texts.push(text);
    return prepare(text);
  };
  patched.query = (text: string) => {
    texts.push(text);
    return query(text);
  };
  try {
    return { result: run(), texts };
  } finally {
    patched.prepare = prepare;
    patched.query = query;
  }
}

// 文の `?` の数だけ、空の値を並べる。実行計画だけを読むので、値は何でもよい。
function placeholdersOf(text: string): number[] {
  return Array.from({ length: text.split("?").length - 1 }, () => 0);
}

describe("the model calls", () => {
  let nextKey = 0;

  // 起動の記録を足す。鍵を渡さなければ、新しい鍵にする。足した起動の鍵を返す。
  function addLaunch(
    runId: string,
    initializedAt: Date,
    telemetryKey: string | null = `key-${nextKey++}`,
  ): string | null {
    db.insert(runLaunches)
      .values({
        runId,
        label: "implementation",
        claudeCodeVersion: null,
        initializedAt,
        telemetryKey,
      })
      .run();
    return telemetryKey;
  }

  let sequence = 0;

  // 記録の行を足す。時刻は、起動の時刻とは別にして、期間に入る基準が起動の時刻であることを確かめる。
  function addCall(
    runId: string,
    launchKey: string | null,
    call: {
      readonly kind?: string;
      readonly model?: string | null;
      readonly effort?: string | null;
      readonly costUsdMicros?: number | null;
      readonly occurredAt?: Date;
    } = {},
  ) {
    db.insert(runApiCalls)
      .values({
        runId,
        launchKey: launchKey ?? "no-key",
        sequence: sequence++,
        kind: call.kind ?? "request",
        occurredAt: call.occurredAt ?? OUTSIDE,
        model: call.model === undefined ? "claude-opus" : call.model,
        effort: call.effort ?? null,
        costUsdMicros: call.costUsdMicros ?? null,
      })
      .run();
  }

  beforeEach(() => {
    nextKey = 0;
    sequence = 0;
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE);
  });

  function modelCalls(period: MetricsPeriod = PERIOD) {
    return read(period).modelCalls;
  }

  test("is empty without launches", () => {
    expect(modelCalls()).toEqual({
      launches: 0,
      launchesWithRecords: 0,
      models: [],
      byEffort: [],
      totals: {
        models: 0,
        groups: 0,
        requests: 0,
        failures: 0,
        costUsdMicros: null,
      },
    });
  });

  test("counts a launch started in the period", () => {
    addLaunch("run-1", INSIDE);

    expect(modelCalls().launches).toBe(1);
  });

  test("does not count a launch started before the period", () => {
    addLaunch("run-1", CREATED_AT);

    expect(modelCalls().launches).toBe(0);
  });

  test("does not count a launch started after the period", () => {
    addLaunch("run-1", OUTSIDE);

    expect(modelCalls().launches).toBe(0);
  });

  test("counts a launch at the start of the period but not at its end", () => {
    addLaunch("run-1", PERIOD.since ?? INSIDE);
    addLaunch("run-1", PERIOD.until ?? INSIDE);

    expect(modelCalls().launches).toBe(1);
  });

  test("counts a launch without a key", () => {
    addLaunch("run-1", INSIDE, null);

    expect(modelCalls().launches).toBe(1);
  });

  test("counts the launches that have records", () => {
    const withRecords = addLaunch("run-1", INSIDE);
    addLaunch("run-1", INSIDE);
    addLaunch("run-1", INSIDE, null);
    addCall("run-1", withRecords);
    addCall("run-1", withRecords);

    expect(modelCalls()).toMatchObject({
      launches: 3,
      launchesWithRecords: 1,
    });
  });

  test("does not count a launch whose records belong to another run", () => {
    addRun("run-2", "item-a", INSIDE);
    const key = addLaunch("run-1", INSIDE);
    addCall("run-2", key);

    expect(modelCalls()).toMatchObject({ launches: 1, launchesWithRecords: 0 });
  });

  test("puts a call in the period of its launch, not of its own time", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { occurredAt: OUTSIDE });

    expect(modelCalls().models.map((row) => row.requests)).toEqual([1]);
  });

  test("leaves out the calls of a launch outside the period", () => {
    const key = addLaunch("run-1", OUTSIDE);
    addCall("run-1", key, { occurredAt: INSIDE });

    expect(modelCalls()).toMatchObject({ models: [], byEffort: [] });
  });

  test("leaves out the calls without a launch row", () => {
    addCall("run-1", "unknown-key", { occurredAt: INSIDE });

    expect(modelCalls()).toMatchObject({ models: [], byEffort: [] });
  });

  test("sums the requests, the failures and the cost by model", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: "a", costUsdMicros: 100 });
    addCall("run-1", key, { model: "a", costUsdMicros: 250 });
    addCall("run-1", key, { model: "a", kind: "error" });
    addCall("run-1", key, { model: "b", costUsdMicros: 7 });

    expect(modelCalls().models).toEqual([
      { model: "a", requests: 2, failures: 1, costUsdMicros: 350 },
      { model: "b", requests: 1, failures: 0, costUsdMicros: 7 },
    ]);
  });

  test("sums the calls of the launches of different runs", () => {
    addRun("run-2", "item-a", INSIDE);
    addCall("run-1", addLaunch("run-1", INSIDE), { model: "a" });
    addCall("run-2", addLaunch("run-2", INSIDE), { model: "a" });

    expect(modelCalls().models.map((row) => row.requests)).toEqual([2]);
  });

  test("keeps the cost null when no request carried one", () => {
    addCall("run-1", addLaunch("run-1", INSIDE), { model: "a" });

    expect(modelCalls().models.map((row) => row.costUsdMicros)).toEqual([null]);
  });

  test("keeps a zero cost as zero", () => {
    addCall("run-1", addLaunch("run-1", INSIDE), {
      model: "a",
      costUsdMicros: 0,
    });

    expect(modelCalls().models.map((row) => row.costUsdMicros)).toEqual([0]);
  });

  test("does not add the cost of a failure record", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: "a", kind: "error", costUsdMicros: 999 });
    addCall("run-1", key, { model: "a", costUsdMicros: 5 });

    expect(modelCalls().models.map((row) => row.costUsdMicros)).toEqual([5]);
  });

  test("groups the calls without a model name in one row", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: null });
    addCall("run-1", key, { model: null, kind: "error" });

    expect(modelCalls().models).toEqual([
      { model: null, requests: 1, failures: 1, costUsdMicros: null },
    ]);
  });

  test("leaves out a row of a kind that is not known", () => {
    addCall("run-1", addLaunch("run-1", INSIDE), {
      model: "a",
      kind: "other",
    });

    expect(modelCalls()).toMatchObject({ models: [], byEffort: [] });
  });

  test("does not count a launch whose only rows are of a kind that is not known", () => {
    addCall("run-1", addLaunch("run-1", INSIDE), {
      model: "a",
      kind: "other",
    });

    expect(modelCalls().launchesWithRecords).toBe(0);
  });

  test("leaves out the launches and the calls of an initial setup item", () => {
    addItem("item-setup", "setup");
    addRun("run-setup", "item-setup", INSIDE);
    addCall("run-setup", addLaunch("run-setup", INSIDE), { model: "a" });

    expect(modelCalls()).toEqual({
      launches: 0,
      launchesWithRecords: 0,
      models: [],
      byEffort: [],
      totals: {
        models: 0,
        groups: 0,
        requests: 0,
        failures: 0,
        costUsdMicros: null,
      },
    });
  });

  test("counts the launches of a review and of an investigation", () => {
    addItem("item-review", "review");
    addRun("run-review", "item-review", INSIDE);
    addItem("item-investigation", "investigation");
    addRun("run-investigation", "item-investigation", INSIDE);
    addCall("run-review", addLaunch("run-review", INSIDE));
    addCall("run-investigation", addLaunch("run-investigation", INSIDE));

    expect(modelCalls()).toMatchObject({ launches: 2, launchesWithRecords: 2 });
  });

  test("counts the launches of a deleted item", () => {
    addCall("run-1", addLaunch("run-1", INSIDE));
    db.update(workItems)
      .set({ deletedAt: INSIDE })
      .where(eq(workItems.id, "item-a"))
      .run();

    expect(modelCalls()).toMatchObject({ launches: 1, launchesWithRecords: 1 });
  });

  test("reads with no end of the period", () => {
    addCall("run-1", addLaunch("run-1", OUTSIDE));

    expect(
      modelCalls({ since: PERIOD.since, until: null }).models,
    ).toHaveLength(1);
  });

  // 文のうち、見分ける言葉を含むものの実行計画。
  function plansOf(marker: string, scope: MetricsScope = {}): string[] {
    addCall("run-1", addLaunch("run-1", INSIDE));
    const { texts } = sqlTexts(() =>
      createSqliteMetricsSource(db).read(PERIOD, scope),
    );
    return texts
      .filter((text) => text.includes(marker))
      .flatMap((text) =>
        db.$client
          .query(`explain query plan ${text}`)
          .all(...placeholdersOf(text))
          .map((row) => JSON.stringify(row)),
      );
  }

  test("goes through the records of the calls once for all the sums", () => {
    expect(
      plansOf('with "call_pairs"').filter((line) =>
        line.includes("run_api_calls"),
      ),
    ).toHaveLength(1);
  });

  test.each([
    ["the sums", 'group by "run_api_calls"."model", "run_api_calls"."effort"'],
    ["the count of the launches", "count(case when exists"],
  ])(
    "finds the calls of a launch by the index of the launch key in %s",
    (_name, marker) => {
      expect(
        [{}, { productId: null, repository: "acme/web" }].map((scope) =>
          plansOf(marker, scope).some((line) =>
            line.includes("run_api_calls_launch_sequence_unique"),
          ),
        ),
      ).toEqual([true, true]);
    },
  );

  test("reads with a period that has only a start", () => {
    addCall("run-1", addLaunch("run-1", OUTSIDE));

    expect(modelCalls({ since: PERIOD.since, until: null }).launches).toBe(1);
  });

  test("reads with a period that has only an end", () => {
    addCall("run-1", addLaunch("run-1", INSIDE));

    expect(modelCalls({ since: null, until: PERIOD.until }).launches).toBe(1);
  });

  test("counts only the launch that has records in a run of two launches", () => {
    const first = addLaunch("run-1", INSIDE);
    addLaunch("run-1", INSIDE);
    addCall("run-1", first);

    expect(modelCalls()).toMatchObject({ launches: 2, launchesWithRecords: 1 });
  });

  test("does not give the calls of a launch to the other launch of its run", () => {
    const first = addLaunch("run-1", INSIDE);
    addLaunch("run-1", OUTSIDE);
    addCall("run-1", first, { model: "a" });

    expect(modelCalls().totals.requests).toBe(1);
  });

  test("sums the calls of two launches of one run to the same model", () => {
    addCall("run-1", addLaunch("run-1", INSIDE), {
      model: "a",
      costUsdMicros: 10,
    });
    addCall("run-1", addLaunch("run-1", INSIDE), {
      model: "a",
      costUsdMicros: 20,
    });

    expect(modelCalls().models).toEqual([
      { model: "a", requests: 2, failures: 0, costUsdMicros: 30 },
    ]);
  });

  test("gives a model that has only failures no requests and no cost", () => {
    addCall("run-1", addLaunch("run-1", INSIDE), {
      model: "a",
      kind: "error",
    });

    expect(modelCalls().models).toEqual([
      { model: "a", requests: 0, failures: 1, costUsdMicros: null },
    ]);
  });

  test("orders the rows by cost, requests and name, and the unnamed last", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: null, costUsdMicros: 999 });
    addCall("run-1", key, { model: "b", costUsdMicros: 5 });
    addCall("run-1", key, { model: "c", costUsdMicros: 100 });
    addCall("run-1", key, { model: "a", costUsdMicros: 5 });
    addCall("run-1", key, { model: "d" });
    addCall("run-1", key, { model: "d" });

    expect(modelCalls().models.map((row) => row.model)).toEqual([
      "c",
      "a",
      "b",
      "d",
      null,
    ]);
  });

  test("counts the totals with the unnamed row as one model", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: "a", costUsdMicros: 7 });
    addCall("run-1", key, { model: "a", kind: "error" });
    addCall("run-1", key, { model: null, costUsdMicros: 3 });

    expect(modelCalls().totals).toEqual({
      models: 2,
      groups: 2,
      requests: 2,
      failures: 1,
      costUsdMicros: 10,
    });
  });

  test("gives zero totals without any call", () => {
    addLaunch("run-1", INSIDE);

    expect(modelCalls().totals).toEqual({
      models: 0,
      groups: 0,
      requests: 0,
      failures: 0,
      costUsdMicros: null,
    });
  });

  test("sums the calls by model and effort, the missing effort as its own row", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: "a", effort: "high", costUsdMicros: 5 });
    addCall("run-1", key, { model: "a", effort: "high", costUsdMicros: 6 });
    addCall("run-1", key, { model: "a", effort: "medium", costUsdMicros: 7 });
    addCall("run-1", key, { model: "a", costUsdMicros: 20 });
    addCall("run-1", key, { model: "a", kind: "error" });

    expect(modelCalls().byEffort).toEqual([
      {
        model: "a",
        effort: null,
        requests: 1,
        failures: 1,
        costUsdMicros: 20,
      },
      {
        model: "a",
        effort: "high",
        requests: 2,
        failures: 0,
        costUsdMicros: 11,
      },
      {
        model: "a",
        effort: "medium",
        requests: 1,
        failures: 0,
        costUsdMicros: 7,
      },
    ]);
  });

  test("orders equal pairs by the effort, the missing one last, and the unnamed model at the end", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: null, effort: "high", costUsdMicros: 99 });
    addCall("run-1", key, { model: "a" });
    addCall("run-1", key, { model: "a", effort: "medium" });
    addCall("run-1", key, { model: "a", effort: "high" });

    expect(
      modelCalls().byEffort.map(({ model, effort }) => [model, effort]),
    ).toEqual([
      ["a", "high"],
      ["a", "medium"],
      ["a", null],
      [null, "high"],
    ]);
  });

  test("does not mix the effort of another run with the same launch key", () => {
    addRun("run-2", "item-a", INSIDE);
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { effort: "high" });
    addCall("run-2", key, { effort: "low" });

    expect(modelCalls().byEffort.map((row) => row.effort)).toEqual(["high"]);
  });

  test("counts the pairs, telling a missing name from the text null", () => {
    const key = addLaunch("run-1", INSIDE);
    addCall("run-1", key, { model: "a", effort: "high" });
    addCall("run-1", key, { model: "a", effort: "null" });
    addCall("run-1", key, { model: "a" });
    addCall("run-1", key, { model: null });
    addCall("run-1", key, { model: null });

    expect(modelCalls().totals).toMatchObject({ models: 2, groups: 4 });
  });

  test("gives the same sums by pair as by model beyond the cap of the rows", () => {
    const key = addLaunch("run-1", INSIDE);
    for (let index = 0; index < 60; index++) {
      addCall("run-1", key, {
        model: `m-${index % 25}`,
        effort: index % 3 === 0 ? null : `e-${index}`,
        kind: index % 7 === 0 ? "error" : "request",
        costUsdMicros: index * 1_000_000,
      });
    }
    const { models, others, byEffort } = computeMetrics(read()).modelCalls;
    const sumOf = (
      rows: readonly {
        readonly requests: number;
        readonly failures: number;
        readonly costUsd: number | null;
      }[],
    ) =>
      rows.reduce<[number, number, number]>(
        ([requests, failures, cost], row) => [
          requests + row.requests,
          failures + row.failures,
          cost + (row.costUsd ?? 0),
        ],
        [0, 0, 0],
      );

    expect([
      byEffort.others === null,
      sumOf([...byEffort.rows, ...(byEffort.others ? [byEffort.others] : [])]),
    ]).toEqual([false, sumOf([...models, ...(others ? [others] : [])])]);
  });

  describe("with thousands of model names", () => {
    const NAMES = MODEL_CALL_GROUPS_READ + 100;

    beforeEach(() => {
      const key = addLaunch("run-1", INSIDE);
      db.transaction(() => {
        for (let index = 0; index < NAMES; index++) {
          addCall("run-1", key, {
            model: `model-${String(index).padStart(5, "0")}`,
            costUsdMicros: index + 1,
          });
        }
        // 名前の順で最後だが、費用が最も高い行。上限で、落とされてはいけない。
        addCall("run-1", key, { model: "zz-dear", costUsdMicros: 1_000_000 });
      });
    });

    test("reads no more rows than the limit", () => {
      expect(modelCalls().models).toHaveLength(MODEL_CALL_GROUPS_READ);
    });

    test("reads no more pairs than the limit, the dearest first", () => {
      const { byEffort } = modelCalls();

      expect([byEffort.length, byEffort[0]?.model]).toEqual([
        MODEL_CALL_GROUPS_READ,
        "zz-dear",
      ]);
    });

    test("counts all the pairs in the totals", () => {
      expect(modelCalls().totals.groups).toBe(NAMES + 1);
    });

    test("keeps the dearest rows", () => {
      expect(modelCalls().models[0]?.model).toBe("zz-dear");
    });

    test("leaves out the cheapest rows", () => {
      expect(
        modelCalls().models.some((row) => row.model === "model-00000"),
      ).toBe(false);
    });

    test("counts all the models in the totals", () => {
      expect(modelCalls().totals.models).toBe(NAMES + 1);
    });

    test("sums all the requests and the cost in the totals", () => {
      expect(modelCalls().totals).toMatchObject({
        requests: NAMES + 1,
        costUsdMicros: (NAMES * (NAMES + 1)) / 2 + 1_000_000,
      });
    });
  });
});

const REVIEW_REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "ok",
  findings: [],
  unverified: [],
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

// 1つの期間を、区切りの並びとして読む。
function readAsSeries(period: MetricsPeriod = PERIOD) {
  return createSqliteMetricsSource(db).readSeries([period]);
}

describe("the reading of the periods in a row", () => {
  beforeEach(() => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "succeeded",
      prNumber: 7,
      pushedSha: "a".repeat(40),
      changeSummary: summary(70),
    });
    addChange("item-a", "run-1", {
      from: "in_review",
      to: "done",
      at: LATER,
      reason: "pr_merged",
      actor: "factory",
    });
    db.insert(prePrReviews)
      .values({
        runId: "run-1",
        headSha: "a".repeat(40),
        outcome: "skipped",
        reason: "empty_diff",
        report: null,
        costUsd: 0,
        activeMs: 0,
        outsideReadCount: 0,
        createdAt: INSIDE,
      })
      .run();
  });

  test("reads nothing from the pre-PR reviews", () => {
    const { texts } = sqlTexts(() => readAsSeries());

    expect(texts.filter((text) => text.includes("pre_pr_reviews"))).toEqual([]);
  });

  test("gives nothing that only the numbers of a whole period use", () => {
    const shared = readAsSeries().flatMap((input) => Object.keys(input));

    expect(Object.keys(read()).filter((key) => !shared.includes(key))).toEqual([
      "prePrReviews",
      "modelCalls",
      "sendBacks",
      "auditAspects",
      "droppedAspects",
      "internalErrorCounts",
    ]);
  });

  test("leaves the change summary of a pull request unread", () => {
    expect(
      readAsSeries().flatMap(({ pullRequests }) =>
        pullRequests.map((pr) => pr.changeSummary),
      ),
    ).toEqual([null]);
  });

  test("reads the change summary of a pull request for a whole period", () => {
    expect(read().pullRequests.map((pr) => pr.changeSummary)).toEqual([
      summary(70),
    ]);
  });

  test("reads the pre-PR reviews for a whole period", () => {
    expect(read().prePrReviews.records).toHaveLength(1);
  });

  test("reads nothing from the model calls", () => {
    const { texts } = sqlTexts(() => readAsSeries());

    expect(texts.filter((text) => text.includes("run_api_calls"))).toEqual([]);
  });

  test("leaves the change summary of a review unread", () => {
    addItem("item-review", "review");
    addRun("run-review", "item-review", INSIDE, {
      result: "succeeded",
      reviewReport: REVIEW_REPORT,
      changeSummary: summary(70),
    });

    expect(
      readAsSeries().flatMap(({ reviews }) =>
        reviews.map((review) => review.changeSummary),
      ),
    ).toEqual([null]);
  });

  test("reads nothing for no periods", () => {
    expect(createSqliteMetricsSource(db).readSeries([])).toEqual([]);
  });

  describe("over several days", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const START = CREATED_AT.getTime();
    const DAYS: readonly MetricsPeriod[] = [0, 1, 2, 3].map((day) => ({
      since: new Date(START + day * DAY_MS),
      until: new Date(START + (day + 1) * DAY_MS),
    }));

    // 1日分の、どの数字にも入る記録を足す。日の始まりちょうどの時刻に置く。
    function addDay(day: number) {
      const at = new Date(START + day * DAY_MS);
      const id = `day-${day}`;
      addItem(id);
      addRun(`run-${id}`, id, at, {
        result: "succeeded",
        prNumber: 10 + day,
        costUsd: 0.1 + day,
        activeMs: 1000 * (day + 1),
        changeSummary: summary(70),
      });
      addRun(`run-${id}-failed`, id, at, {
        result: "failed",
        costUsd: 0.2,
        activeMs: 500,
      });
      for (const [to, reason, actor] of [
        ["paused", "stopped", "factory"],
        ["in_review", "pr_created", "factory"],
        ["done", "pr_merged", "factory"],
        ["todo", "retry", "human"],
      ] as const) {
        addChange(id, `run-${id}`, { from: "running", to, at, reason, actor });
      }
      addItem(`review-${day}`, "review");
      addRun(`run-review-${day}`, `review-${day}`, at, {
        result: "succeeded",
        costUsd: 0.3,
        reviewReport: { ...REVIEW_REPORT, executed: day === 0 },
      });
      db.insert(changeRequests)
        .values({
          id: `req-${day}`,
          workItemId: id,
          originRunId: `run-${id}`,
          requestedAt: at,
          runId: null,
        })
        .run();
      db.insert(changeRequestEntries)
        .values({
          id: `entry-${day}`,
          changeRequestId: `req-${day}`,
          position: 0,
          kind: "review_finding",
          body: "Fix it.",
        })
        .run();
      db.insert(reviewFindingHandoffs)
        .values({
          entryId: `entry-${day}`,
          reviewRunId: `run-review-${day}`,
          findingIndex: 0,
          reviewedHeadSha: "a".repeat(40),
          label: "must",
          depth: null,
          title: "t",
        })
        .run();
      createSqliteInternalErrorStore(db).add({
        at,
        source: "github",
        kind: "gh_network",
      });
      createSqliteServerStartStore(db).add({
        startedAt: at,
        pid: 1,
        reason: "unexpected",
      });
    }

    beforeEach(() => {
      addDay(0);
      addDay(1);
      addDay(3);
    });

    test("gives each period the numbers that it has when it is read alone", () => {
      const series = createSqliteMetricsSource(db).readSeries(DAYS);

      expect(series.map(computeSeriesMetrics)).toEqual(
        DAYS.map((day) => computeSeriesMetrics(read(day))),
      );
    });

    test("tells the periods apart", () => {
      const series = createSqliteMetricsSource(db).readSeries(DAYS);

      expect(
        series.map((input) => [
          input.pullRequests.length,
          input.startedRuns.length,
          input.retryCount,
          input.mergedItemRuns.length,
          input.reviews.length,
          input.handedOffFindings.length,
          input.spending.length,
          input.failures.internalErrors.count,
          input.failures.unexpectedStops.count,
        ]),
      ).toEqual([
        [1, 2, 1, 2, 1, 1, 2, 1, 1],
        // `beforeEach` の外側が、2日後に始めて3日後に取り込まれた1件を足している。
        [1, 2, 1, 2, 1, 1, 2, 1, 1],
        [0, 1, 0, 0, 0, 0, 1, 0, 0],
        [2, 2, 1, 3, 1, 1, 2, 1, 1],
      ]);
    });

    test("leaves out what lies between the periods", () => {
      const [first, , , last] = DAYS;
      const apart = [first, last].filter((day) => day !== undefined);

      expect(
        createSqliteMetricsSource(db)
          .readSeries(apart)
          .map(({ startedRuns }) => startedRuns.length),
      ).toEqual([2, 2]);
    });

    test("asks the database no more often for more periods", () => {
      const source = createSqliteMetricsSource(db);
      const one = sqlTexts(() => source.readSeries(DAYS.slice(0, 1)));
      const all = sqlTexts(() => source.readSeries(DAYS));

      expect(all.texts).toHaveLength(one.texts.length);
    });
  });
});

describe("the aspects of the findings that the coordinators dropped", () => {
  const HEAD = "a".repeat(40);

  // タスクと実行と、PR 前のレビューの記録と、そのまとめ役の結果を足す。
  function addCoordination(
    runId: string,
    createdAt: Date,
    coordination: Coordination,
    kind: "feature" | "setup" = "feature",
  ) {
    addItem(`item-${runId}`, kind);
    addRun(runId, `item-${runId}`, INSIDE);
    addReviewOf(runId, HEAD, createdAt, coordination);
  }

  function addReviewOf(
    runId: string,
    headSha: string,
    createdAt: Date,
    coordination: Coordination,
  ) {
    db.insert(prePrReviews)
      .values({
        runId,
        headSha,
        outcome: "failed",
        reason: "time_cap",
        costUsd: 0,
        activeMs: 0,
        outsideReadCount: 0,
        createdAt,
      })
      .run();
    createSqliteReviewReaderRepository(db).saveCoordination(
      { runId, headSha },
      { coordination, costUsd: 0, activeMs: 0 },
    );
  }

  const dropping = (
    ...aspects: readonly (ReviewAspect | null)[]
  ): Coordination => ({
    outcome: "finished",
    merged: [],
    dropped: aspects.map((aspect) => ({
      finding: {
        path: null,
        line: null,
        label: "nits",
        depth: null,
        aspect,
        title: "A",
        body: "",
        checked: [],
      },
      reason: "Guarded.",
      path: "src/a.ts",
      line: 1,
    })),
  });

  const read = () => createSqliteMetricsSource(db).read(PERIOD).droppedAspects;

  test("are read from every coordinator that finished, also from those that dropped nothing", () => {
    addCoordination("run-1", INSIDE, dropping("ui", null));
    addCoordination("run-2", LATER, dropping());
    addCoordination("run-3", LATER, { outcome: "not_started" });

    expect(read()).toEqual([["ui", null], []]);
  });

  test("are counted once for each head that a run reviewed", () => {
    addCoordination("run-1", INSIDE, dropping("ui"));
    addReviewOf("run-1", "b".repeat(40), LATER, dropping("design"));

    expect(read()).toEqual([["ui"], ["design"]]);
  });

  test("are put in the period by the time of the review, without the setups", () => {
    addCoordination("run-1", OUTSIDE, dropping("ui"));
    addCoordination("run-2", INSIDE, dropping("design"), "setup");

    expect(read()).toEqual([]);
  });

  test("are not read for the numbers of each part of a period", () => {
    addCoordination("run-1", INSIDE, dropping("ui"));
    const { texts } = sqlTexts(() => readAsSeries());

    expect(
      texts.filter((text) => text.includes("pre_pr_review_coordinations")),
    ).toEqual([]);
  });
});

describe("the aspects of the findings of the audits", () => {
  function addAudit(id: string) {
    addItem(id, "investigation");
    db.insert(audits)
      .values({
        workItemId: id,
        runId: `origin-${id}`,
        mergeCommitSha: "a".repeat(40),
        createdAt: CREATED_AT,
      })
      .run();
  }

  function addReport(
    workItemId: string,
    id: string,
    startedAt: Date,
    aspects: readonly string[],
    finishedAt = startedAt,
  ) {
    addRun(id, workItemId, startedAt, {
      finishedAt,
      result: "succeeded",
      report: {
        overview: null,
        conclusion: "指摘あり",
        confidence: null,
        confidenceReason: null,
        findings: aspects.map((aspect) => ({
          title: "【中】A",
          body: `防げた段: 実装\n直す所: プロダクトのコード\n提案: なし\n観点: ${aspect}`,
          references: [],
        })),
        scope: [],
        unverified: [],
        nextSteps: [],
        unstructured: false,
        truncated: false,
      },
    });
  }

  const readAudits = () =>
    createSqliteMetricsSource(db).read(PERIOD).auditAspects;

  const read = () =>
    readAudits().map(({ findings }) => findings.map(({ aspect }) => aspect));

  test("are read from every finding, also from those that chose no proposal", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, ["impact", "なし", "speed"]);

    expect(read()).toEqual([["impact", "none", null]]);
  });

  test("are put in the period by the time the report was finished", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", CREATED_AT, ["impact"], INSIDE);
    addAudit("audit-2");
    addReport("audit-2", "run-2", INSIDE, ["ui"], OUTSIDE);

    expect(read()).toEqual([["impact"]]);
  });

  test("are read from the newest report of an audit only", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, ["impact"]);
    addReport("audit-1", "run-2", LATER, ["ui"]);

    expect(read()).toEqual([["ui"]]);
  });

  test("are read from the last report when a later run ended without one", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, ["impact"]);
    addRun("run-2", "audit-1", LATER, { finishedAt: LATER, result: "failed" });

    expect(read()).toEqual([["impact"]]);
  });

  test("are read from the later attempt when both started at the same time", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, ["impact"]);
    addReport("audit-1", "run-2", INSIDE, ["ui"]);
    db.update(runs).set({ attempt: 2 }).where(eq(runs.id, "run-2")).run();

    expect(read()).toEqual([["ui"]]);
  });

  test("count an audit without findings as an empty list", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, []);

    expect(read()).toEqual([[]]);
  });

  test("leave out the reports of other investigations and those that cannot be read", () => {
    addItem("item-1", "investigation");
    addReport("item-1", "run-1", INSIDE, ["impact"]);
    addAudit("audit-1");
    addReport("audit-1", "run-2", INSIDE, ["ui"]);
    db.update(runs).set({ report: "{" }).where(eq(runs.id, "run-2")).run();

    expect(read()).toEqual([]);
  });

  test("are not read for the series", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, ["impact"]);
    const { texts } = sqlTexts(() => readAsSeries());

    expect(texts.filter((text) => text.includes('"audits"'))).toEqual([]);
  });

  test("come with the stage that could have prevented the problem", () => {
    addAudit("audit-1");
    addReport("audit-1", "run-1", INSIDE, ["impact"]);

    expect(readAudits()[0]?.findings).toEqual([
      { aspect: "impact", stage: "実装" },
    ]);
  });

  describe("with the reviews of the pull request", () => {
    // `addAudit("audit-1")` が、PR を作った実行として指す ID。
    const ORIGIN = "origin-audit-1";

    function report(
      aspects: readonly ReviewAspect[] | null,
      overrides: Partial<ReviewReport> = {},
    ): ReviewReport {
      return {
        outcome: "reviewed",
        stopReason: null,
        summary: "Looks fine",
        findings: [],
        unverified: [],
        checked: [],
        ciFailed: false,
        aspects,
        headSha: "a".repeat(40),
        mode: "read_only",
        executed: false,
        ranPrCode: null,
        previous: null,
        unstructured: false,
        truncated: false,
        ...overrides,
      };
    }

    function addPre(
      runId: string,
      columns: {
        readonly headSha?: string;
        readonly outcome?: string;
        readonly reason?: string;
        readonly report?: string;
      },
    ) {
      db.insert(prePrReviews)
        .values({
          runId,
          headSha: columns.headSha ?? "a".repeat(40),
          outcome: columns.outcome ?? "reviewed",
          reason: columns.reason ?? null,
          report: columns.report ?? null,
          costUsd: 0,
          activeMs: 0,
          outsideReadCount: 0,
          createdAt: CREATED_AT,
        })
        .run();
    }

    // PR の記録を足す。`workItemId` が null の行は、レビューのタスクを完全に消した後か、断った PR である。
    function addPullRequest(
      columns: {
        readonly nodeId?: string;
        readonly repositoryGithubId?: string;
        readonly repositoryFullName?: string;
        readonly number?: number;
        readonly disposition?: "added" | "declined";
        readonly workItemId?: string | null;
      } = {},
    ) {
      db.insert(githubPullRequests)
        .values({
          githubNodeId: columns.nodeId ?? "pr-node",
          repositoryFullName: columns.repositoryFullName ?? "Acme/Web",
          repositoryGithubId: columns.repositoryGithubId ?? "repo-1",
          number: columns.number ?? 7,
          url: "https://github.com/acme/web/pull/7",
          trigger: "label",
          disposition: columns.disposition ?? "added",
          workItemId:
            columns.workItemId === undefined
              ? "item-review"
              : columns.workItemId,
          decidedAt: CREATED_AT,
        })
        .run();
    }

    function addPost(
      id: string,
      startedAt: Date,
      reviewReport: ReviewReport | null,
      nodeId = "pr-node",
    ) {
      addRun(id, "item-review", startedAt, {
        result: "succeeded",
        ...(reviewReport === null ? {} : { reviewReport }),
      });
      db.insert(pullRequestReviews)
        .values({
          id: `review-${id}`,
          githubNodeId: nodeId,
          runId: id,
          headSha: "a".repeat(40),
          viewerLogin: "viewer",
          configSha: "c".repeat(40),
          mode: "read_only",
          trigger: "label",
          createdAt: startedAt,
        })
        .run();
    }

    const reviews = () => readAudits()[0]?.reviews;

    beforeEach(() => {
      addAudit("audit-1");
      addReport("audit-1", "run-1", INSIDE, ["impact"]);
      addItem("item-origin");
      addRun(ORIGIN, "item-origin", CREATED_AT, {
        result: "succeeded",
        prNumber: 7,
      });
      addItem("item-review", "review");
    });

    test("reads the aspects of the reviews before and after the pull request", () => {
      addPre(ORIGIN, { report: JSON.stringify(report(["acceptance"])) });
      addPullRequest();
      addPost("run-first", CREATED_AT, report(["impact"]));
      addPost("run-second", INSIDE, report(["impact", "ui"]));

      expect(reviews()).toEqual([["acceptance"], ["impact"], ["impact", "ui"]]);
    });

    test.each<[string, ReviewReport]>([
      ["has no record of the aspects", report(null)],
      [
        "stopped on the way",
        report(["impact"], { outcome: "stopped", stopReason: "moved" }),
      ],
      ["ended in plain text", report(["impact"], { unstructured: true })],
    ])("cannot tell what a review saw that %s", (_case, one) => {
      addPre(ORIGIN, { report: JSON.stringify(one) });
      addPullRequest();
      addPost("run-post", CREATED_AT, one);

      expect(reviews()).toEqual([null, null]);
    });

    test("cannot tell what a review saw whose report cannot be read", () => {
      addPre(ORIGIN, { report: "{broken" });
      addPullRequest();
      addPost("run-post", CREATED_AT, report(["impact"]));
      db.update(runs)
        .set({ reviewReport: "{broken" })
        .where(eq(runs.id, "run-post"))
        .run();

      expect(reviews()).toEqual([null, null]);
    });

    test("cannot tell what the reviews saw that ended without a report", () => {
      addPre(ORIGIN, { outcome: "failed", reason: "no_report" });
      addPullRequest();
      addPost("run-post", CREATED_AT, null);

      expect(reviews()).toEqual([null, null]);
    });

    test("leaves out a review before the pull request that was skipped", () => {
      addPre(ORIGIN, { outcome: "skipped", reason: "empty_diff" });

      expect(reviews()).toEqual([]);
    });

    test("has no review for a pull request whose reviews never started", () => {
      addPullRequest();

      expect(reviews()).toEqual([]);
    });

    test("reads the aspects that the readers were picked for, finished or not", () => {
      addRun("run-stopped", "item-origin", CREATED_AT, { result: "failed" });
      db.update(runs)
        .set({ continuesRunId: "run-stopped" })
        .where(eq(runs.id, ORIGIN))
        .run();
      const readers = createSqliteReviewReaderRepository(db);
      readers.plan(
        { runId: "run-stopped", headSha: "a".repeat(40) },
        [["acceptance", "impact"]],
        CREATED_AT,
      );
      readers.plan(
        { runId: ORIGIN, headSha: "a".repeat(40) },
        [["acceptance", "impact"], ["ui"]],
        CREATED_AT,
      );

      expect([...(readAudits()[0]?.picked ?? [])].toSorted()).toEqual([
        "acceptance",
        "acceptance",
        "impact",
        "impact",
        "ui",
      ]);
    });

    test("leaves out the readers of another pull request", () => {
      addRun("run-other", "item-origin", CREATED_AT, { result: "failed" });
      createSqliteReviewReaderRepository(db).plan(
        { runId: "run-other", headSha: "a".repeat(40) },
        [["ui"]],
        CREATED_AT,
      );

      expect(readAudits()[0]?.picked).toEqual([]);
    });

    test("reads the reviews before the pull request from the stopped runs that it continues", () => {
      addRun("run-stopped", "item-origin", CREATED_AT, { result: "failed" });
      addRun("run-between", "item-origin", CREATED_AT, { result: "failed" });
      db.update(runs)
        .set({ continuesRunId: "run-stopped" })
        .where(inArray(runs.id, ["run-between", ORIGIN]))
        .run();
      addPre("run-stopped", { report: JSON.stringify(report(["ui"])) });
      addPre("run-between", { report: JSON.stringify(report(["design"])) });
      addPre(ORIGIN, { report: JSON.stringify(report(["impact"])) });

      expect(reviews()?.toSorted()).toEqual([["design"], ["impact"], ["ui"]]);
    });

    test("cannot tell what the reviews saw after their work item was purged", () => {
      addPre(ORIGIN, { report: JSON.stringify(report(["impact"])) });
      addPullRequest({ workItemId: null });

      expect(reviews()).toEqual([["impact"], null]);
    });

    // ラベルを付け直した PR の記録は、新しいタスクを指す。そのタスクだけを消すと、前のタスクのレビューが残る。
    test("still reads the reviews of another work item after the last one was purged", () => {
      addPullRequest({ workItemId: null });
      addPost("run-post", CREATED_AT, report(["impact", "ui"]));

      expect(reviews()).toEqual([null, ["impact", "ui"]]);
    });

    test("has no review for a pull request that the factory declined to review", () => {
      addPullRequest({ disposition: "declined", workItemId: null });

      expect(reviews()).toEqual([]);
    });

    test.each<[string, Parameters<typeof addPullRequest>[0]]>([
      ["number", { number: 8 }],
      ["repository", { repositoryFullName: "acme/api" }],
    ])("leaves out the reviews of another %s", (_case, columns) => {
      addPullRequest(columns);
      addPost("run-post", CREATED_AT, report(["impact"]));

      expect(reviews()).toEqual([]);
    });

    test("leaves out the reviews of a repository that took over the name", () => {
      db.update(runs)
        .set({ repositoryId: "repo-1" })
        .where(eq(runs.id, ORIGIN))
        .run();
      addPullRequest({ repositoryGithubId: "repo-2" });
      addPost("run-post", CREATED_AT, report(["impact"]));

      expect(reviews()).toEqual([]);
    });

    test("has no review after the run that made the pull request was purged", () => {
      db.delete(runs).where(eq(runs.id, ORIGIN)).run();
      addPullRequest();
      addPost("run-post", CREATED_AT, report(["impact"]));

      expect(reviews()).toEqual([]);
    });
  });
});

describe("the reasons of the runs that failed or stopped", () => {
  beforeEach(() => {
    addItem("item-a");
    addRun("run-1", "item-a", INSIDE, {
      result: "failed",
      failureKind: "checks_failed",
    });
  });

  test("reads the reason that was already kept with the run", () => {
    expect(countedRuns()).toEqual([
      { ...startedRun("failed", false), failureKind: "checks_failed" },
    ]);
  });

  test("reads a reason it does not know as no reason", () => {
    db.run(sql`update runs set failure_kind = 'from_the_future'`);

    expect(countedRuns()).toEqual([startedRun("failed", false)]);
  });

  test.each([
    ["still waits", null],
    ["was answered", LATER],
  ])("reads that a run went on to wait for input (%s)", (_case, answeredAt) => {
    db.insert(inputRequests)
      .values({
        id: "stop-1",
        workItemId: "item-a",
        runId: "run-1",
        failureKind: "checks_failed",
        facts: "{}",
        agentMessage: null,
        agentMessageTruncated: false,
        askedAt: INSIDE,
        note: null,
        answeredAt,
        continuationRunId: null,
        closedAt: null,
      })
      .run();

    expect(read().startedRuns.map((run) => run.awaitedInput)).toEqual([true]);
  });

  test("reads that a human finished the run as needing no change", () => {
    addChange("item-a", "run-1", {
      from: "awaiting_input",
      to: "done",
      at: LATER,
      reason: "no_change_needed",
      actor: "human",
    });

    expect(read().startedRuns.map((run) => run.changeUnneeded)).toEqual([true]);
  });

  test("reads the work item of a run and when the run began", () => {
    const item = db
      .select({
        id: workItems.id,
        number: workItems.number,
        title: workItems.title,
      })
      .from(workItems)
      .get();

    expect(
      read().startedRuns.map(({ workItem, startedAt }) => ({
        workItem,
        startedAt,
      })),
    ).toEqual([{ workItem: item ?? null, startedAt: INSIDE }]);
  });

  test("has no work item to open once the item is in the trash", () => {
    db.update(workItems).set({ deletedAt: LATER }).run();

    expect(read().startedRuns.map((run) => run.workItem)).toEqual([null]);
  });

  test("does not read the work items for the numbers of the buckets", () => {
    const [bucket] = createSqliteMetricsSource(db).readSeries([PERIOD]);

    expect(bucket?.startedRuns.map((run) => run.workItem)).toEqual([null]);
  });
});

describe("the internal errors and the unexpected stops", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;

  function addError(at: Date, kind = "gh_network") {
    createSqliteInternalErrorStore(db).add({ at, source: "github", kind });
  }

  function addStart(startedAt: Date, reason: "unexpected" | "manual") {
    createSqliteServerStartStore(db).add({ startedAt, pid: 1, reason });
  }

  function beginAt(since: Date) {
    for (const subject of ["internal_errors", "server_starts"]) {
      db.insert(failureRecording)
        .values({ subject, since })
        .onConflictDoUpdate({
          target: failureRecording.subject,
          set: { since },
        })
        .run();
    }
  }

  const countsOf = (period: MetricsPeriod) =>
    computeFailureCounts(read(period).failures);

  test("has no record before the first one", () => {
    expect(read().failures).toEqual({
      period: PERIOD,
      internalErrors: { recordedSince: null, count: 0 },
      unexpectedStops: { recordedSince: null, count: 0 },
    });
  });

  test("counts the errors of the period by source and kind", () => {
    beginAt(CREATED_AT);
    addError(INSIDE);
    addError(LATER);
    addError(LATER, "npm_timeout");
    addError(OUTSIDE);

    expect(read().internalErrorCounts).toEqual([
      { source: "github", kind: "gh_network", count: 2 },
      { source: "github", kind: "npm_timeout", count: 1 },
    ]);
  });

  test("counts only the starts after an unexpected stop", () => {
    beginAt(CREATED_AT);
    addStart(INSIDE, "unexpected");
    addStart(LATER, "manual");
    addStart(OUTSIDE, "unexpected");

    expect(read().failures.unexpectedStops).toEqual({
      recordedSince: CREATED_AT,
      count: 1,
    });
  });

  test("leaves out the old start that the purge keeps", () => {
    beginAt(CREATED_AT);
    addStart(INSIDE, "unexpected");
    createSqliteServerStartStore(db).purgeBefore(LATER.getTime());

    expect([
      db.select().from(serverStarts).all().length,
      read().failures.unexpectedStops,
    ]).toEqual([1, { recordedSince: LATER, count: 0 }]);
  });

  test("shows that a purge took a part of the period", () => {
    beginAt(CREATED_AT);
    addError(INSIDE);
    addError(LATER);
    createSqliteInternalErrorStore(db).purgeBefore(LATER.getTime());

    expect(countsOf(PERIOD).internalErrors).toEqual({
      count: 1,
      recording: "partial",
      since: LATER.toISOString(),
    });
  });

  test("adds up over the days to the numbers of the whole period", () => {
    beginAt(CREATED_AT);
    const start = CREATED_AT.getTime() + DAY_MS;
    for (const [day, hours] of [
      [0, [0, 23]],
      [1, []],
      [2, [0, 12]],
    ] as const) {
      for (const hour of hours) {
        const at = new Date(start + day * DAY_MS + hour * 60 * 60 * 1000);
        addError(at);
        addStart(at, "unexpected");
      }
    }
    const days = [0, 1, 2].map((day) =>
      countsOf({
        since: new Date(start + day * DAY_MS),
        until: new Date(start + (day + 1) * DAY_MS),
      }),
    );
    const whole = countsOf(PERIOD);

    expect([
      days.map((one) => one.internalErrors.count),
      days.map((one) => one.unexpectedStops.count),
      whole.internalErrors.count,
      whole.unexpectedStops.count,
    ]).toEqual([[2, 0, 2], [2, 0, 2], 4, 4]);
  });
});
