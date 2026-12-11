import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  PullRequestReviewRecord,
  PullRequestReviewStore,
} from "@/server/application/ports/pull-request-review-store";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const HEAD = "a".repeat(40);
const CONFIG = "b".repeat(40);

let db: AppDatabase;
let store: PullRequestReviewStore;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = createSqlitePullRequestReviewStore(db);
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: "item-1",
      title: "acme/blog#7 のレビュー",
      kind: "review",
      description: "",
      productId: null,
      repository: null,
      source: "github_pull_request",
      status: "todo",
      createdAt: NOW,
      updatedAt: NOW,
    },
    pullRequest: {
      id: "PR_1",
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 7,
      url: "https://github.com/acme/blog/pull/7",
    },
    triggeredAt: NOW,
    headSha: "a".repeat(40),
    at: NOW,
  });
  for (const id of ["run-1", "run-2"]) {
    createSqliteRunRepository(db).add({
      id,
      workItemId: "item-1",
      attempt: 1,
      repository: "acme/blog",
      branch: "chore/afk-1",
      startedAt: NOW,
      extensionRepository: null,
      extensionSha: null,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

function review(
  overrides: Partial<
    Omit<PullRequestReviewRecord, "executed" | "stopReason" | "reads">
  > = {},
) {
  return {
    id: "review-1",
    pullRequestId: "PR_1",
    runId: "run-1",
    headSha: HEAD,
    viewerLogin: "me",
    configSha: CONFIG,
    mode: "read_only",
    trigger: "label",
    draftPolicy: "others",
    createdAt: NOW,
    ...overrides,
  } satisfies Omit<
    PullRequestReviewRecord,
    "executed" | "stopReason" | "reads"
  >;
}

describe("record", () => {
  test("keeps what the run reviewed, and that the code was not run yet", () => {
    store.record(review());

    expect(store.findByRunId("run-1")).toEqual({
      ...review(),
      executed: false,
      stopReason: null,
      reads: {
        started: 0,
        audited: 0,
        reads: 0,
        matched: 0,
        outside: 0,
        unconfirmed: 0,
        unknown: 0,
      },
    });
  });

  test("writes the record of a run again with new values when the preparation starts over", () => {
    store.record(review());

    store.record(review({ id: "review-2", headSha: "c".repeat(40) }));

    expect(
      db.values(sql`SELECT id, head_sha FROM pull_request_reviews`),
    ).toEqual([["review-1", "c".repeat(40)]]);
  });

  test("forgets that the code was run when the preparation starts over", () => {
    store.record(review({ mode: "executing" }));
    store.settle("run-1", { executed: true, stopReason: null });

    store.record(review({ mode: "executing" }));

    expect(store.findByRunId("run-1")).toMatchObject({
      executed: false,
      stopReason: null,
    });
  });

  test("keeps what the agent read when the preparation starts over", () => {
    store.record(review());
    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 4,
      matched: 4,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });

    store.record(review({ headSha: "c".repeat(40) }));

    expect(store.findByRunId("run-1")?.reads).toEqual({
      started: 1,
      audited: 1,
      reads: 4,
      matched: 4,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("keeps one record for each run", () => {
    store.record(review());
    store.record(review({ id: "review-2", runId: "run-2" }));

    expect(db.values(sql`SELECT count(*) FROM pull_request_reviews`)).toEqual([
      [2],
    ]);
  });
});

describe("findByRunId", () => {
  test("returns undefined for a run without a record", () => {
    expect(store.findByRunId("run-2")).toBeUndefined();
  });

  test("throws for a record whose mode is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET mode = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: mode invalid_value",
    );
  });

  test("throws for a record whose trigger is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET trigger = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: trigger invalid_value",
    );
  });

  test("throws for a record whose draft policy is not known", () => {
    store.record(review());
    db.run(sql`UPDATE pull_request_reviews SET draft_policy = 'odd'`);

    expect(() => store.findByRunId("run-1")).toThrow(
      "Invalid pull request review row review-1: draft_policy invalid_value",
    );
  });

  test("keeps the draft policy of the preparation", () => {
    store.record({ ...review(), draftPolicy: "all" });

    expect(store.findByRunId("run-1")?.draftPolicy).toBe("all");
  });
});

describe("settle", () => {
  test("writes that the code was run", () => {
    store.record(review({ mode: "executing" }));

    store.settle("run-1", { executed: true, stopReason: null });

    expect(store.findByRunId("run-1")).toMatchObject({
      executed: true,
      stopReason: null,
    });
  });

  test("writes why the code was not run", () => {
    store.record(review({ mode: "executing" }));

    store.settle("run-1", { executed: false, stopReason: "Not safe" });

    expect(store.findByRunId("run-1")).toMatchObject({
      executed: false,
      stopReason: "Not safe",
    });
  });

  test("leaves the other runs as they were", () => {
    store.record(review({ mode: "executing" }));
    store.record(review({ id: "review-2", runId: "run-2" }));

    store.settle("run-1", { executed: true, stopReason: null });

    expect(store.findByRunId("run-2")?.executed).toBe(false);
  });
});

describe("beginReads and endReads", () => {
  test("count the reads that the agent made across the starts", () => {
    store.record(review());

    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 3,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 2,
      matched: 1,
      outside: 1,
      unconfirmed: 2,
      unknown: 3,
    });

    expect(store.findByRunId("run-1")?.reads).toEqual({
      started: 2,
      audited: 2,
      reads: 5,
      matched: 4,
      outside: 1,
      unconfirmed: 2,
      unknown: 3,
    });
  });

  test("leave a start without an audit when the audit never arrives", () => {
    store.record(review());

    store.beginReads("run-1");
    store.endReads("run-1", undefined);

    expect(store.findByRunId("run-1")?.reads).toEqual({
      started: 1,
      audited: 0,
      reads: 0,
      matched: 0,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  });

  test("leave the other runs as they were", () => {
    store.record(review());
    store.record(review({ id: "review-2", runId: "run-2" }));

    store.beginReads("run-1");
    store.endReads("run-1", {
      reads: 3,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });

    expect(store.findByRunId("run-2")?.reads.started).toBe(0);
  });
});
