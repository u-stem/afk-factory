import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { FindingFixStore } from "@/server/application/ports/finding-fix-store";
import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFindingFixStore } from "@/server/infrastructure/db/sqlite-finding-fix-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const HEAD = "a".repeat(40);
const PUSHED = "b".repeat(40);

function report(): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Done.",
    findings: [
      {
        path: "a.ts",
        line: 1,
        label: "imo",
        depth: null,
        aspect: null,
        title: "One",
        body: "One.",
        checked: [],
      },
      {
        path: null,
        line: null,
        label: "nits",
        depth: null,
        aspect: null,
        title: "Two",
        body: "Two.",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

let db: AppDatabase;
let store: FindingFixStore;

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteFindingFixStore(db);
  const items = createSqliteWorkItemRepository(db);
  const item = (id: string, overrides: Partial<NewWorkItem>): NewWorkItem => ({
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    source: "ui",
    status: "in_review",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  });
  items.add(item("origin", {}));
  items.add(
    item("review", {
      kind: "review",
      source: "github_pull_request",
      status: "reported",
    }),
  );
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-origin",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: NOW,
  });
  runs.update("run-origin", {
    result: "succeeded",
    prNumber: 7,
    prUrl: "https://github.com/acme/blog/pull/7",
    pushedSha: HEAD,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-review",
    workItemId: "review",
    attempt: 1,
    repository: "acme/blog",
    branch: "review/run-review",
    startedAt: NOW,
  });
  runs.update("run-review", {
    result: "succeeded",
    finishedAt: NOW,
    reviewReport: report(),
  });
});

afterEach(() => {
  db.$client.close();
});

// 指摘を渡す。2件の指摘を、1つの依頼に並べる。
function handOff(requestId = "request-1") {
  const finding = (index: number) => ({
    id: `entry-${requestId}-${index}`,
    kind: "review_finding" as const,
    body: "Body",
    github: null,
    finding: {
      reviewRunId: "run-review",
      index,
      reviewedHeadSha: HEAD,
      label: "imo" as const,
      depth: null,
      aspect: null,
      path: "a.ts",
      line: 1,
      title: `Title ${index}`,
    },
  });
  createSqliteReviewHandoffStore(db).handOff({
    runId: "run-review",
    pullRequestId: "PR_1",
    workItemId: "origin",
    originRunId: "run-origin",
    reviewedHeadSha: HEAD,
    entries: [finding(0), finding(1)],
    carried: [],
    newRequestId: requestId,
    maxEntries: 50,
    roundLimit: FINDING_FIX_LIMIT,
    at: NOW,
  });
}

// 依頼を、修正の実行で始めたことにする。
function startFix(requestId: string, runId: string, result: string) {
  createSqliteRunRepository(db).add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: "origin",
    attempt: 2,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: NOW,
  });
  db.run(
    sql`UPDATE runs SET result = ${result}, pushed_sha = ${result === "succeeded" ? PUSHED : null} WHERE id = ${runId}`,
  );
  db.run(
    sql`UPDATE change_requests SET run_id = ${runId} WHERE id = ${requestId}`,
  );
}

describe("listByReviewRun", () => {
  test("returns nothing for a review whose findings were not handed off", () => {
    expect(store.listByReviewRun("run-review")).toEqual([]);
  });

  test("returns one row per finding with the request that carries it", () => {
    handOff();

    expect(
      store
        .listByReviewRun("run-review")
        .map(({ findingIndex, workItemId, facts }) => ({
          findingIndex,
          workItemId,
          request: facts.request,
          requestId: facts.requestId,
        }))
        .sort((a, b) => a.findingIndex - b.findingIndex),
    ).toEqual([
      {
        findingIndex: 0,
        workItemId: "origin",
        request: "queued",
        requestId: "request-1",
      },
      {
        findingIndex: 1,
        workItemId: "origin",
        request: "queued",
        requestId: "request-1",
      },
    ]);
  });

  test("returns the review run id the finding was written in", () => {
    handOff();

    expect(store.listByReviewRun("run-review")[0]?.reviewRunId).toBe(
      "run-review",
    );
  });

  test("returns the request time of the request", () => {
    handOff();

    expect(store.listByReviewRun("run-review")[0]?.facts.requestedAt).toEqual(
      NOW,
    );
  });

  test("does not return the entries of another review run", () => {
    handOff();

    expect(store.listByReviewRun("run-other")).toEqual([]);
  });

  test("reads a started request as started with its run", () => {
    handOff();
    startFix("request-1", "run-fix", "succeeded");

    expect(store.listByReviewRun("run-review")[0]?.facts).toMatchObject({
      request: "started",
      fixRun: { result: "succeeded", pushed: true },
    });
  });

  test("reports a run without a pushed commit as not pushed", () => {
    handOff();
    startFix("request-1", "run-fix", "failed");

    expect(store.listByReviewRun("run-review")[0]?.facts.fixRun).toEqual({
      result: "failed",
      pushed: false,
    });
  });

  test("reads a withdrawn request as withdrawn", () => {
    handOff();
    db.run(sql`UPDATE change_requests SET withdrawn_at = ${NOW.getTime()}`);

    expect(store.listByReviewRun("run-review")[0]?.facts.request).toBe(
      "withdrawn",
    );
  });

  test("reads the reply the fix run wrote", () => {
    handOff();
    startFix("request-1", "run-fix", "succeeded");
    db.run(
      sql`UPDATE change_request_entries SET reply_kind = 'decline', reply_body = 'Not needed.', replied_at = ${NOW.getTime()} WHERE id = 'entry-request-1-0'`,
    );

    expect(
      store
        .listByReviewRun("run-review")
        .find(({ findingIndex }) => findingIndex === 0)?.facts.reply,
    ).toEqual({ kind: "decline", body: "Not needed." });
  });

  test("reads no reply before the fix run answers", () => {
    handOff();

    expect(store.listByReviewRun("run-review")[0]?.facts.reply).toBeNull();
  });

  test("throws for a reply kind that is not known", () => {
    handOff();
    db.run(
      sql`UPDATE change_request_entries SET reply_kind = 'other', reply_body = 'x', replied_at = ${NOW.getTime()} WHERE id = 'entry-request-1-0'`,
    );

    expect(() => store.listByReviewRun("run-review")).toThrow(
      "Invalid finding entry row entry-request-1-0: replyKind invalid_value",
    );
  });

  test("throws for a reply kind that has no body", () => {
    handOff();
    db.run(
      sql`UPDATE change_request_entries SET reply_kind = 'fix' WHERE id = 'entry-request-1-0'`,
    );

    expect(() => store.listByReviewRun("run-review")).toThrow(
      "replyBody invalid_value",
    );
  });

  test("throws for a run result that is not known", () => {
    handOff();
    startFix("request-1", "run-fix", "succeeded");
    db.run(sql`UPDATE runs SET result = 'other' WHERE id = 'run-fix'`);

    expect(() => store.listByReviewRun("run-review")).toThrow(
      "runResult invalid_value",
    );
  });
});
