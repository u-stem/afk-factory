import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { MetricsPeriod } from "@/server/domain/metrics";
import { EMPTY_SEND_BACK_INPUT } from "@/server/domain/metrics-send-backs.test-support";
import type { WorkItemKind } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  designRedos,
  requirementsRedos,
  runDesigns,
  runs,
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { readSendBacks } from "@/server/infrastructure/db/send-back-reads";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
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

function addItem(id: string, kind: WorkItemKind = "feature") {
  createSqliteWorkItemRepository(db).add({
    id,
    source: "ui",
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

function addRun(id: string, workItemId: string, startedAt: Date = INSIDE) {
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt,
  });
}

function addChange(
  workItemId: string,
  runId: string | null,
  change: {
    readonly from: string;
    readonly to: string;
    readonly at: Date;
    readonly reason: string;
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
      actor: "human",
    })
    .run();
}

function addDesign(runId: string) {
  db.insert(runDesigns)
    .values({
      runId,
      design: "{}",
      digest: "digest",
      costUsd: 0,
      activeMs: 0,
      createdAt: INSIDE,
    })
    .run();
}

function read(period: MetricsPeriod = PERIOD) {
  return readSendBacks(db, period, {});
}

describe("readSendBacks", () => {
  test("reads nothing from an empty record", () => {
    expect(read()).toEqual(EMPTY_SEND_BACK_INPUT);
  });

  describe("the redos of a gate document", () => {
    // `previous` の実行を、`next` の実行で書き直させた。
    function redo(
      table: typeof requirementsRedos | typeof designRedos,
      workItemId: string,
      previous: string,
      next: string,
      at: Date = INSIDE,
    ) {
      addRun(previous, workItemId);
      addRun(next, workItemId);
      db.insert(table)
        .values({
          runId: next,
          previousRunId: previous,
          note: "Write it again",
          createdAt: at,
        })
        .run();
    }

    test("tells the gate of a requirements redo by the design of the run before", () => {
      addItem("item-a");
      redo(requirementsRedos, "item-a", "run-1", "run-2");
      addItem("item-b");
      redo(requirementsRedos, "item-b", "run-3", "run-4");
      addDesign("run-3");

      expect([...read().gateRedos].sort()).toEqual([
        "design_gate_to_requirements",
        "requirements_gate_to_requirements",
      ]);
    });

    test("puts a design redo on the design gate", () => {
      addItem("item-a");
      redo(designRedos, "item-a", "run-1", "run-2");
      addDesign("run-1");

      expect(read().gateRedos).toEqual(["design_gate_to_design"]);
    });

    test("counts a redo by the time it was asked for", () => {
      addItem("item-a");
      redo(requirementsRedos, "item-a", "run-1", "run-2", OUTSIDE);
      redo(designRedos, "item-a", "run-3", "run-4", OUTSIDE);

      expect(read().gateRedos).toEqual([]);
      expect(read({ since: null, until: null }).gateRedos).toHaveLength(2);
    });

    test("leaves out the redos of a setup item", () => {
      addItem("item-a", "setup");
      redo(requirementsRedos, "item-a", "run-1", "run-2");
      redo(designRedos, "item-a", "run-3", "run-4");

      expect(read().gateRedos).toEqual([]);
    });

    test("leaves out the redos of an investigation item", () => {
      addItem("item-a", "investigation");
      redo(requirementsRedos, "item-a", "run-1", "run-2");
      redo(designRedos, "item-a", "run-3", "run-4");

      expect(read().gateRedos).toEqual([]);
    });

    test("counts the redos of a deleted item", () => {
      addItem("item-a");
      redo(designRedos, "item-a", "run-1", "run-2");
      db.update(workItems)
        .set({ deletedAt: INSIDE })
        .where(eq(workItems.id, "item-a"))
        .run();

      expect(read().gateRedos).toEqual(["design_gate_to_design"]);
    });
  });

  test("counts the arrivals at each gate and in review in the period", () => {
    addItem("item-a");
    addItem("item-b", "setup");
    for (const [reason, at] of [
      ["requirements_written", INSIDE],
      ["requirements_written", LATER],
      ["requirements_written", OUTSIDE],
      ["design_written", INSIDE],
      ["pr_created", INSIDE],
      ["pr_updated", INSIDE],
    ] as const) {
      addChange("item-a", null, { from: "running", to: "paused", at, reason });
      addChange("item-b", null, { from: "running", to: "paused", at, reason });
    }

    const input = read();

    expect(input.gateArrivals).toEqual({ requirements: 2, design: 1 });
    expect(input.pullRequestsInReview).toBe(1);
  });

  describe("the change requests", () => {
    function addRequest(
      id: string,
      columns: { readonly runId?: string; readonly withdrawnAt?: Date } = {},
    ) {
      db.insert(changeRequests)
        .values({
          id,
          workItemId: "item-a",
          originRunId: "run-origin",
          requestedAt: INSIDE,
          runId: columns.runId ?? null,
          withdrawnAt: columns.withdrawnAt ?? null,
        })
        .run();
    }

    function addEntries(requestId: string, ...kinds: string[]) {
      kinds.forEach((kind, position) => {
        db.insert(changeRequestEntries)
          .values({
            id: `entry-${position}-of-${requestId}`,
            changeRequestId: requestId,
            position,
            kind,
            body: "Rename the button.",
          })
          .run();
      });
    }

    beforeEach(() => {
      addItem("item-a");
      addRun("run-origin", "item-a");
    });

    test("reads the kinds of a request that started a run in the period", () => {
      addRun("run-fix", "item-a", INSIDE);
      addRequest("request-1", { runId: "run-fix" });
      addEntries("request-1", "screen", "review_comment", "review_comment");
      addRun("run-empty", "item-a", INSIDE);
      addRequest("request-2", { runId: "run-empty" });

      expect(read().changeRequestKinds).toEqual([
        ["screen", "review_comment", "review_comment"],
        [],
      ]);
    });

    test("leaves out a queued request and a request withdrawn before it started", () => {
      addRequest("request-1");
      addEntries("request-1", "screen");
      addRequest("request-2", { withdrawnAt: INSIDE });
      addEntries("request-2", "screen");

      expect(read().changeRequestKinds).toEqual([]);
    });

    test("counts a request by the start of its run", () => {
      addRun("run-fix", "item-a", OUTSIDE);
      addRequest("request-1", { runId: "run-fix" });
      addEntries("request-1", "screen");

      expect(read().changeRequestKinds).toEqual([]);
    });

    test("throws with the row ID on a kind it does not know", () => {
      addRun("run-fix", "item-a", INSIDE);
      addRequest("request-1", { runId: "run-fix" });
      addEntries("request-1", "mystery");

      expect(() => read()).toThrow(
        "Invalid change request entry row entry-0-of-request-1: kind invalid_value",
      );
    });
  });

  describe("the retries of a pull request closed in review", () => {
    // PR を閉じて中止にし、やり直す。
    function closeAndRetry(
      runId: string,
      retriedAt: Date = LATER,
      from = "in_review",
    ) {
      addChange("item-a", runId, {
        from,
        to: "canceled",
        at: INSIDE,
        reason: from === "in_review" ? "pr_closed" : "cancel",
      });
      addChange("item-a", null, {
        from: "canceled",
        to: "todo",
        at: retriedAt,
        reason: "retry",
      });
    }

    beforeEach(() => {
      addItem("item-a");
    });

    test("reads the close reason of the run whose pull request was closed", () => {
      addRun("run-1", "item-a");
      createSqliteRunRepository(db).update("run-1", {
        closeReason: "approach",
      });
      closeAndRetry("run-1");
      addRun("run-2", "item-a");
      closeAndRetry("run-2");

      expect(read().pullRequestRedos).toEqual(["approach", null]);
    });

    test("leaves out a retry that did not follow a pull request closed in review", () => {
      addRun("run-1", "item-a");
      closeAndRetry("run-1", LATER, "running");

      expect(read().pullRequestRedos).toEqual([]);
    });

    test("leaves out a retry after a later change than the closing", () => {
      addRun("run-1", "item-a");
      addChange("item-a", "run-1", {
        from: "in_review",
        to: "canceled",
        at: INSIDE,
        reason: "pr_closed",
      });
      addChange("item-a", null, {
        from: "canceled",
        to: "failed",
        at: INSIDE,
        reason: "undo_cancel",
      });
      addChange("item-a", null, {
        from: "failed",
        to: "todo",
        at: LATER,
        reason: "retry",
      });

      expect(read().pullRequestRedos).toEqual([]);
    });

    test("counts a pull request closed on GitHub while a fix run was going", () => {
      addRun("run-1", "item-a");
      for (const from of ["running", "paused"]) {
        addChange("item-a", "run-1", {
          from,
          to: "canceled",
          at: INSIDE,
          reason: "pr_closed",
        });
        addChange("item-a", null, {
          from: "canceled",
          to: "todo",
          at: LATER,
          reason: "retry",
        });
      }

      expect(read().pullRequestRedos).toEqual([null, null]);
    });

    test("leaves out a closing without the run of the pull request", () => {
      addChange("item-a", null, {
        from: "in_review",
        to: "canceled",
        at: INSIDE,
        reason: "pr_closed",
      });
      addChange("item-a", null, {
        from: "canceled",
        to: "todo",
        at: LATER,
        reason: "retry",
      });

      expect(read().pullRequestRedos).toEqual([]);
    });

    test("leaves out a retry of a review item canceled by its closed pull request", () => {
      addItem("item-b", "review");
      addRun("run-1", "item-b");
      addChange("item-b", "run-1", {
        from: "running",
        to: "canceled",
        at: INSIDE,
        reason: "pr_closed",
      });
      addChange("item-b", null, {
        from: "canceled",
        to: "todo",
        at: LATER,
        reason: "retry",
      });

      expect(read().pullRequestRedos).toEqual([]);
    });

    test("counts a retry by the time of the retry", () => {
      addRun("run-1", "item-a");
      closeAndRetry("run-1", OUTSIDE);

      expect(read().pullRequestRedos).toEqual([]);
    });

    test("throws with the run ID on a close reason it does not know", () => {
      addRun("run-1", "item-a");
      db.update(runs)
        .set({ closeReason: "mystery" })
        .where(eq(runs.id, "run-1"))
        .run();
      closeAndRetry("run-1");

      expect(() => read()).toThrow(
        "Invalid run row run-1: closeReason invalid_value",
      );
    });
  });
});

describe("createSqliteMetricsSource of the send-backs", () => {
  test("reads the send-backs only for the whole period", () => {
    addItem("item-a");
    addChange("item-a", null, {
      from: "running",
      to: "in_review",
      at: INSIDE,
      reason: "pr_created",
    });
    const source = createSqliteMetricsSource(db);

    expect(source.read(PERIOD).sendBacks.pullRequestsInReview).toBe(1);
    expect(
      source.readSeries([PERIOD]).filter((input) => "sendBacks" in input),
    ).toEqual([]);
  });
});
