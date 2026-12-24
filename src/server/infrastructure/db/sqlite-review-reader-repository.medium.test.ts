import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { CoordinationRecord } from "@/server/application/ports/review-reader-repository";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { ReviewReader } from "@/server/domain/review-readers";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteReviewReaderRepository } from "@/server/infrastructure/db/sqlite-review-reader-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-24T00:00:00.000Z");
const AT = { runId: "run-1", headSha: "a".repeat(40) };
const OTHER = { runId: "run-1", headSha: "b".repeat(40) };
const SPENT = { costUsd: 0.75, activeMs: 4000 };

const FINDING: ReviewReport["findings"][number] = {
  path: "src/a.ts",
  line: 3,
  label: "must",
  depth: null,
  aspect: "design",
  title: "A title",
  body: "A body",
  checked: [],
};

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Looks fine.",
  findings: [FINDING],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: ["design"],
  headSha: AT.headSha,
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const FINISHED: ReviewReader = {
  index: 0,
  aspects: ["acceptance", "impact"],
  ...SPENT,
  outcome: "finished",
  reason: null,
  report: REPORT,
};

const UNREADABLE: ReviewReader = {
  index: 0,
  aspects: ["acceptance", "impact"],
  ...SPENT,
  outcome: "failed",
  reason: "unreadable_record",
  report: null,
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  createSqliteWorkItemRepository(db).add({
    id: "item-1",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
  });
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: NOW,
  });
});

afterEach(() => {
  db.$client.close();
});

// 割り振りだけを足した保存先。
function planned() {
  const repository = createSqliteReviewReaderRepository(db);
  repository.plan(AT, [["acceptance", "impact"], ["design"]], NOW);
  return repository;
}

describe("the readers of a pre-PR review", () => {
  test("are planned in the order they start", () => {
    expect(planned().list(AT)).toEqual([
      { index: 0, aspects: ["acceptance", "impact"], outcome: "planned" },
      { index: 1, aspects: ["design"], outcome: "planned" },
    ]);
  });

  test("belong to one commit", () => {
    expect(planned().list(OTHER)).toEqual([]);
  });

  test("are not planned twice", () => {
    const repository = planned();

    expect(() => repository.plan(AT, [["design"]], NOW)).toThrow();
  });

  test.each<ReviewReader>([
    FINISHED,
    {
      ...FINISHED,
      outcome: "failed",
      reason: "budget_cap",
      report: null,
    },
    {
      ...FINISHED,
      outcome: "not_started",
      reason: null,
      report: null,
    },
  ])("read back what one of them came to: $outcome", (reader) => {
    const repository = planned();
    repository.finish(AT, reader);

    expect(repository.list(AT)).toEqual([
      reader,
      { index: 1, aspects: ["design"], outcome: "planned" },
    ]);
  });

  test("refuse the result of a reader that was not planned", () => {
    expect(() => planned().finish(AT, { ...FINISHED, index: 2 })).toThrow(
      "The run run-1 has no planned reader 2",
    );
  });

  test.each([
    ["an unknown outcome", sql`UPDATE pre_pr_review_readers SET outcome = 'x'`],
    [
      "an unknown reason",
      sql`UPDATE pre_pr_review_readers SET outcome = 'failed', reason = 'x'`,
    ],
    [
      "a report that cannot be read",
      sql`UPDATE pre_pr_review_readers SET report = 'x'`,
    ],
  ])("fail, and log once, for %s", (_name, change) => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const repository = planned();
    repository.finish(AT, FINISHED);
    db.run(change);

    const [first] = repository.list(AT);
    repository.list(AT);
    const calls = logged.mock.calls.length;
    logged.mockRestore();

    expect([first, calls]).toEqual([UNREADABLE, 1]);
  });
});

describe("the coordination of a pre-PR review", () => {
  const DROPPED: CoordinationRecord = {
    coordination: {
      outcome: "finished",
      dropped: [
        { finding: FINDING, reason: "Guarded.", path: "src/b.ts", line: 2 },
      ],
      merged: [{ kept: FINDING, duplicates: [FINDING] }],
    },
    ...SPENT,
  };

  test("has no record at first", () => {
    expect(planned().findCoordination(AT)).toBeUndefined();
  });

  test.each<CoordinationRecord>([
    DROPPED,
    { coordination: { outcome: "failed", reason: "time_cap" }, ...SPENT },
    { coordination: { outcome: "not_started" }, costUsd: 0, activeMs: 0 },
  ])("reads back $coordination.outcome", (record) => {
    const repository = planned();
    repository.saveCoordination(AT, record);

    expect([
      repository.findCoordination(AT),
      repository.findCoordination(OTHER),
    ]).toEqual([record, undefined]);
  });

  test("replaces the record of the same commit", () => {
    const repository = planned();
    repository.saveCoordination(AT, {
      coordination: { outcome: "failed", reason: "time_cap" },
      ...SPENT,
    });
    repository.saveCoordination(AT, DROPPED);

    expect(repository.findCoordination(AT)).toEqual(DROPPED);
  });

  test.each([
    [
      "dropped findings that are not JSON",
      sql`UPDATE pre_pr_review_coordinations SET dropped = 'x'`,
    ],
    [
      "dropped findings of another shape",
      sql`UPDATE pre_pr_review_coordinations SET dropped = '[1]'`,
    ],
    [
      "no dropped findings",
      sql`UPDATE pre_pr_review_coordinations SET dropped = NULL`,
    ],
    [
      "no merged findings",
      sql`UPDATE pre_pr_review_coordinations SET merged = NULL`,
    ],
    [
      "an unknown outcome",
      sql`UPDATE pre_pr_review_coordinations SET outcome = 'x'`,
    ],
  ])("fails for %s", (_name, change) => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const repository = planned();
    repository.saveCoordination(AT, DROPPED);
    db.run(change);

    const found = repository.findCoordination(AT);
    const calls = logged.mock.calls;
    logged.mockRestore();

    expect([found?.coordination, calls]).toEqual([
      { outcome: "failed", reason: "unreadable_record" },
      [["Unreadable pre-PR review reader record in run run-1"]],
    ]);
  });
});
