import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const HEAD_A = "a".repeat(40);
const HEAD_B = "b".repeat(40);

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Looks fine.",
  findings: [
    {
      path: "src/a.ts",
      line: 3,
      label: "must",
      title: "A title",
      body: "A body",
    },
  ],
  unverified: ["Did not run it"],
  headSha: HEAD_A,
  mode: "read_only",
  executed: false,
  previous: null,
  unstructured: false,
  truncated: false,
};

const REVIEWED: PrePrReview = {
  runId: "run-1",
  headSha: HEAD_A,
  outcome: "reviewed",
  reason: null,
  report: REPORT,
  costUsd: 0.75,
  activeMs: 4000,
  outsideReadCount: 2,
  forcedReason: null,
  createdAt: new Date("2026-12-01T01:00:00.000Z"),
};

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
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
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
  }
  const runs = createSqliteRunRepository(db);
  for (const [id, workItemId] of [
    ["run-1", "item-1"],
    ["run-2", "item-1"],
    ["run-3", "item-2"],
  ] as const) {
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId,
      attempt: 1,
      repository: "acme/web",
      branch: `feature/afk-${id}`,
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

describe("createSqlitePrePrReviewRepository", () => {
  test("reads back a reviewed record with its report", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    repository.record(REVIEWED);

    expect(repository.listByRun("run-1")).toEqual([REVIEWED]);
  });

  test("reads back a failed record with its reason and no report", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const failed: PrePrReview = {
      ...REVIEWED,
      outcome: "failed",
      reason: "budget_cap",
      report: null,
    };
    repository.record(failed);

    expect(repository.listByRun("run-1")).toEqual([failed]);
  });

  test("reads back a skipped record with its reason and no report", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const skipped: PrePrReview = {
      ...REVIEWED,
      outcome: "skipped",
      reason: "empty_diff",
      report: null,
      costUsd: 0,
      activeMs: 0,
    };
    repository.record(skipped);

    expect(repository.listByRun("run-1")).toEqual([skipped]);
  });

  test("reads back that the risk made the change a target", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const forced: PrePrReview = { ...REVIEWED, forcedReason: "risk" };
    repository.record(forced);

    expect(repository.listByRun("run-1")).toEqual([forced]);
  });

  test("reads back that the requirements made the change a target", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const forced: PrePrReview = { ...REVIEWED, forcedReason: "requirements" };
    repository.record(forced);

    expect(repository.listByRun("run-1")).toEqual([forced]);
  });

  test("reads a row whose forced reason is unknown as a failed record, with no reason", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record(REVIEWED);
    db.run(sql`UPDATE pre_pr_reviews SET forced_reason = 'luck'`);

    expect(repository.listByRun("run-1")).toEqual([
      {
        ...REVIEWED,
        outcome: "failed",
        reason: "unreadable_record",
        report: null,
        forcedReason: null,
      },
    ]);
    error.mockRestore();
  });

  test("lists the records of a run oldest first", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const later: PrePrReview = {
      ...REVIEWED,
      headSha: HEAD_B,
      createdAt: new Date("2026-12-01T02:00:00.000Z"),
    };
    repository.record(later);
    repository.record(REVIEWED);

    expect(
      repository.listByRun("run-1").map((review) => review.headSha),
    ).toEqual([HEAD_A, HEAD_B]);
  });

  test("keeps the order of insertion for records made at the same time", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    repository.record({ ...REVIEWED, headSha: HEAD_B });
    repository.record(REVIEWED);

    expect(
      repository.listByRun("run-1").map((review) => review.headSha),
    ).toEqual([HEAD_B, HEAD_A]);
  });

  test("returns nothing for a run without records", () => {
    const repository = createSqlitePrePrReviewRepository(db);

    expect(repository.listByRun("run-1")).toEqual([]);
  });

  test("refuses a second record for the same run and head", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    repository.record(REVIEWED);

    expect(() => repository.record(REVIEWED)).toThrow();
  });

  test("groups the records of an item by run and leaves out other items", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    repository.record(REVIEWED);
    repository.record({ ...REVIEWED, runId: "run-2" });
    repository.record({ ...REVIEWED, runId: "run-3" });

    expect([...repository.listByWorkItem("item-1").keys()].toSorted()).toEqual([
      "run-1",
      "run-2",
    ]);
  });

  test("lists the records of a run in a work item oldest first", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    repository.record({
      ...REVIEWED,
      headSha: HEAD_B,
      createdAt: new Date("2026-12-01T02:00:00.000Z"),
    });
    repository.record(REVIEWED);

    expect(
      repository
        .listByWorkItem("item-1")
        .get("run-1")
        ?.map((review) => review.headSha),
    ).toEqual([HEAD_A, HEAD_B]);
  });

  test("reads a reviewed row whose report cannot be read as a failed record", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record(REVIEWED);
    db.run(sql`UPDATE pre_pr_reviews SET report = '{"summary":1}'`);

    expect(repository.listByRun("run-1")).toEqual([
      {
        ...REVIEWED,
        outcome: "failed",
        reason: "unreadable_record",
        report: null,
      },
    ]);
    error.mockRestore();
  });

  test("logs a reviewed row whose report cannot be read, without the report", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record(REVIEWED);
    db.run(sql`UPDATE pre_pr_reviews SET report = 'not json'`);
    repository.listByRun("run-1");

    expect(error).toHaveBeenCalledWith(
      "Unreadable pre-PR review record in run run-1",
    );
    error.mockRestore();
  });

  test("logs a report that cannot be read once, not at every read", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record(REVIEWED);
    db.run(sql`UPDATE pre_pr_reviews SET report = 'not json'`);
    repository.listByRun("run-1");
    repository.listByWorkItem("item-1");

    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  test("reads a row whose outcome is unknown as a failed record", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record(REVIEWED);
    db.run(sql`UPDATE pre_pr_reviews SET outcome = 'maybe'`);

    expect(repository.listByRun("run-1")).toEqual([
      {
        ...REVIEWED,
        outcome: "failed",
        reason: "unreadable_record",
        report: null,
      },
    ]);
    error.mockRestore();
  });

  test("reads a failed row whose reason is not a failure reason as a failed record", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record({
      ...REVIEWED,
      outcome: "failed",
      reason: "agent_error",
      report: null,
    });
    db.run(sql`UPDATE pre_pr_reviews SET reason = 'empty_diff'`);

    expect(
      repository.listByRun("run-1").map((review) => review.reason),
    ).toEqual(["unreadable_record"]);
    error.mockRestore();
  });

  test("reads a skipped row whose reason is not a skip reason as a failed record", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record({
      ...REVIEWED,
      outcome: "skipped",
      reason: "empty_diff",
      report: null,
    });
    db.run(sql`UPDATE pre_pr_reviews SET reason = 'agent_error'`);

    expect(
      repository.listByRun("run-1").map((review) => review.outcome),
    ).toEqual(["failed"]);
    error.mockRestore();
  });

  test("keeps listing the other records when one row cannot be read", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const error = spyOn(console, "error").mockImplementation(() => {});
    repository.record(REVIEWED);
    repository.record({
      ...REVIEWED,
      headSha: HEAD_B,
      createdAt: new Date("2026-12-01T02:00:00.000Z"),
    });
    db.run(
      sql`UPDATE pre_pr_reviews SET outcome = 'maybe' WHERE head_sha = ${HEAD_A}`,
    );

    expect(repository.listByWorkItem("item-1").get("run-1")).toHaveLength(2);
    error.mockRestore();
  });

  test("reads back the count of the reads outside the worktree", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    repository.record({ ...REVIEWED, outsideReadCount: 3 });

    expect(repository.listByRun("run-1")[0]?.outsideReadCount).toBe(3);
  });
});
