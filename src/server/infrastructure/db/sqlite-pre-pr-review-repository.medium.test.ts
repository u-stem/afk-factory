import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type { FinishedPrePrReviewFix } from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqlitePrePrReviewRepository } from "@/server/infrastructure/db/sqlite-pre-pr-review-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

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
      depth: null,
      aspect: null,
      title: "A title",
      body: "A body",
      checked: [],
    },
  ],
  unverified: ["Did not run it"],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: HEAD_A,
  mode: "read_only",
  executed: false,
  ranPrCode: null,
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
    const forced: PrePrReview = { ...REVIEWED, forcedReason: "caution" };
    repository.record(forced);

    expect(repository.listByRun("run-1")).toEqual([forced]);
  });

  test("reads back that the review is of the last child of a split item", () => {
    const repository = createSqlitePrePrReviewRepository(db);
    const last: PrePrReview = { ...REVIEWED, lastChild: true };
    repository.record(last);

    expect(repository.listByRun("run-1")).toEqual([last]);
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

  describe("the records of the fixes", () => {
    const STARTED_AT = new Date("2026-12-01T02:00:00.000Z");
    const FIXED_HEAD = "f".repeat(40);
    const FIXED: FinishedPrePrReviewFix = {
      runId: "run-1",
      headSha: HEAD_A,
      createdAt: STARTED_AT,
      state: "finished",
      outcome: "fixed",
      reason: null,
      fixedHeadSha: FIXED_HEAD,
      findings: [
        { status: "fixed", reply: "Added the check" },
        { status: "declined", reply: "Out of scope" },
        { status: "answered", reply: "On purpose" },
        { status: "unfixed" },
      ],
      costUsd: 0.4,
      activeMs: 9000,
    };
    const NOT_FIXED: FinishedPrePrReviewFix = {
      ...FIXED,
      outcome: "not_fixed",
      reason: "verification_failed",
      fixedHeadSha: null,
    };

    test("reads back a record that was only started", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.startFix({
        runId: "run-1",
        headSha: HEAD_A,
        createdAt: STARTED_AT,
      });

      expect(repository.listFixesByRun("run-1")).toEqual([
        {
          runId: "run-1",
          headSha: HEAD_A,
          createdAt: STARTED_AT,
          state: "started",
        },
      ]);
    });

    test("refuses to start a second fix of the same run and head", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const input = {
        runId: "run-1",
        headSha: HEAD_A,
        createdAt: STARTED_AT,
      };
      repository.startFix(input);

      expect(() => repository.startFix(input)).toThrow();
    });

    test("writes the result over the started record and keeps the time it started", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.startFix({
        runId: "run-1",
        headSha: HEAD_A,
        createdAt: STARTED_AT,
      });
      repository.finishFix({
        ...FIXED,
        createdAt: new Date("2026-12-01T05:00:00.000Z"),
      });

      expect(repository.listFixesByRun("run-1")).toEqual([FIXED]);
    });

    test("writes a result without a started record", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.finishFix(NOT_FIXED);

      expect(repository.listFixesByRun("run-1")).toEqual([NOT_FIXED]);
    });

    test("reads back a result that kept nothing and has no reason", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const declined: FinishedPrePrReviewFix = {
        ...NOT_FIXED,
        reason: null,
        findings: [{ status: "declined", reply: "Not needed" }],
      };
      repository.finishFix(declined);

      expect(repository.listFixesByRun("run-1")).toEqual([declined]);
    });

    test("drops a started record", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.startFix({
        runId: "run-1",
        headSha: HEAD_A,
        createdAt: STARTED_AT,
      });
      repository.dropStartedFix("run-1", HEAD_A);

      expect(repository.listFixesByRun("run-1")).toEqual([]);
    });

    test("does not drop a finished record", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.finishFix(FIXED);
      repository.dropStartedFix("run-1", HEAD_A);

      expect(repository.listFixesByRun("run-1")).toEqual([FIXED]);
    });

    test("keeps the records of different heads of a run", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.finishFix(FIXED);
      repository.finishFix({ ...NOT_FIXED, headSha: HEAD_B });

      expect(
        repository.listFixesByRun("run-1").map((fix) => fix.headSha),
      ).toEqual([HEAD_A, HEAD_B]);
    });

    test("groups the records of an item by run", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.finishFix(FIXED);
      repository.finishFix({ ...NOT_FIXED, runId: "run-2" });
      repository.finishFix({ ...NOT_FIXED, runId: "run-3" });

      expect([...repository.listFixesByWorkItem("item-1").keys()]).toEqual([
        "run-1",
        "run-2",
      ]);
    });

    test("reads a row whose findings cannot be read as a record that kept nothing", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const error = spyOn(console, "error").mockImplementation(() => {});
      repository.finishFix(FIXED);
      db.run(sql`UPDATE pre_pr_review_fixes SET findings = '[{"status":"x"}]'`);

      expect(repository.listFixesByRun("run-1")).toEqual([
        {
          ...FIXED,
          outcome: "not_fixed",
          reason: "unreadable_record",
          fixedHeadSha: null,
          findings: [],
        },
      ]);
      error.mockRestore();
    });

    test("reads a row with a reason that it does not know as a record that kept nothing", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const error = spyOn(console, "error").mockImplementation(() => {});
      repository.finishFix(NOT_FIXED);
      db.run(sql`UPDATE pre_pr_review_fixes SET reason = 'weird'`);

      expect(repository.listFixesByRun("run-1")[0]).toMatchObject({
        reason: "unreadable_record",
      });
      error.mockRestore();
    });

    test("reads a fixed row without the new head as a record that kept nothing", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const error = spyOn(console, "error").mockImplementation(() => {});
      repository.finishFix(FIXED);
      db.run(sql`UPDATE pre_pr_review_fixes SET fixed_head_sha = NULL`);

      expect(repository.listFixesByRun("run-1")[0]).toMatchObject({
        outcome: "not_fixed",
        reason: "unreadable_record",
      });
      error.mockRestore();
    });

    test("reads a row with a state that it does not know as a record that kept nothing", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const error = spyOn(console, "error").mockImplementation(() => {});
      repository.finishFix(FIXED);
      db.run(sql`UPDATE pre_pr_review_fixes SET state = 'paused'`);

      expect(repository.listFixesByRun("run-1")[0]).toMatchObject({
        outcome: "not_fixed",
        reason: "unreadable_record",
      });
      error.mockRestore();
    });

    test("reads a finished row without findings as a record that kept nothing", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const error = spyOn(console, "error").mockImplementation(() => {});
      repository.finishFix(FIXED);
      db.run(sql`UPDATE pre_pr_review_fixes SET findings = NULL`);

      expect(repository.listFixesByRun("run-1")[0]).toMatchObject({
        outcome: "not_fixed",
        reason: "unreadable_record",
      });
      error.mockRestore();
    });

    test("logs an unreadable row once, without its text", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const error = spyOn(console, "error").mockImplementation(() => {});
      repository.finishFix(FIXED);
      db.run(sql`UPDATE pre_pr_review_fixes SET findings = 'not json'`);
      repository.listFixesByRun("run-1");
      repository.listFixesByRun("run-1");

      expect(error.mock.calls).toEqual([
        ["Unreadable pre-PR review fix record in run run-1"],
      ]);
      error.mockRestore();
    });
  });

  describe("the later resolutions", () => {
    const COMMIT_1 = "1".repeat(40);
    const COMMIT_2 = "2".repeat(40);

    test("reads back the resolutions in the order of the findings", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.saveLaterResolutions(
        "run-1",
        HEAD_A,
        [
          { finding: 3, commit: COMMIT_1 },
          { finding: 1, commit: COMMIT_2 },
        ],
        CREATED_AT,
      );

      expect(repository.listLaterResolutions("run-1", HEAD_A)).toEqual([
        { finding: 1, commit: COMMIT_2 },
        { finding: 3, commit: COMMIT_1 },
      ]);
    });

    test("replaces the commit and the time of the same finding, and keeps the others", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const later = new Date(CREATED_AT.getTime() + 1000);
      repository.saveLaterResolutions(
        "run-1",
        HEAD_A,
        [
          { finding: 1, commit: COMMIT_1 },
          { finding: 2, commit: COMMIT_1 },
        ],
        CREATED_AT,
      );
      repository.saveLaterResolutions(
        "run-1",
        HEAD_A,
        [{ finding: 2, commit: COMMIT_2 }],
        later,
      );

      expect(
        db.values(
          sql`SELECT finding, commit_sha, created_at FROM pre_pr_later_resolutions ORDER BY finding`,
        ),
      ).toEqual([
        [1, COMMIT_1, CREATED_AT.getTime()],
        [2, COMMIT_2, later.getTime()],
      ]);
    });

    test("writes nothing for no resolution", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      repository.saveLaterResolutions("run-1", HEAD_A, [], CREATED_AT);

      expect(repository.listLaterResolutions("run-1", HEAD_A)).toEqual([]);
    });

    test("keeps the runs and the reviewed commits apart", () => {
      const repository = createSqlitePrePrReviewRepository(db);
      const resolutions = [{ finding: 1, commit: COMMIT_1 }];
      repository.saveLaterResolutions("run-1", HEAD_A, resolutions, CREATED_AT);

      expect([
        repository.listLaterResolutions("run-1", HEAD_B),
        repository.listLaterResolutions("run-2", HEAD_A),
      ]).toEqual([[], []]);
    });
  });
});
