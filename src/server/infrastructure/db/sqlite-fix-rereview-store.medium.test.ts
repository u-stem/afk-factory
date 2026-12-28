import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  FixRereviewCandidate,
  FixRereviewState,
  FixRereviewStore,
} from "@/server/application/ports/fix-rereview-store";
import { limitedReplyBody } from "@/server/domain/change-request";
import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const FIX_FINISHED = new Date("2026-12-09T15:00:00.000Z");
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
let store: FixRereviewStore;

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteFixRereviewStore(db);
  db.run(
    sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at, work_item_id) VALUES ('PR_1', 'acme/blog', 'R_1', 7, 'https://github.com/acme/blog/pull/7', 'label', 'added', ${NOW.getTime()}, NULL)`,
  );
});

afterEach(() => {
  db.$client.close();
});

function workItem(
  id: string,
  overrides: Partial<NewWorkItem> = {},
): NewWorkItem {
  return {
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
  };
}

// 元のタスク(確認待ち)と、PR を作った実行と、指摘を運んだ修正の実行を足す。
function addOrigin() {
  createSqliteWorkItemRepository(db).add(workItem("origin"));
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
}

// 確認待ちのレビューのタスクと、成功で終わった実行と、実行の記録を足す。PR の記録は、このタスクを指す。
function addReview(attempt = 1, status = "reported") {
  const items = createSqliteWorkItemRepository(db);
  if (items.findById("review") === undefined) {
    items.add(
      workItem("review", {
        kind: "review",
        source: "github_pull_request",
        status: "todo",
      }),
    );
    db.run(
      sql`UPDATE github_pull_requests SET work_item_id = 'review' WHERE github_node_id = 'PR_1'`,
    );
  }
  db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'review'`);
  const runId = `run-review-${attempt}`;
  const startedAt = new Date(NOW.getTime() + attempt * 1000);
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: "review",
    attempt,
    repository: "acme/blog",
    branch: `review/${runId}`,
    startedAt,
  });
  runs.update(runId, {
    result: "succeeded",
    finishedAt: startedAt,
    reviewReport: report(),
  });
  db.run(
    sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES (${`review-${runId}`}, ${runId}, 'PR_1', ${HEAD}, 'me', ${HEAD}, 'executing', 'label', 'others', 0, ${startedAt.getTime()})`,
  );
  return runId;
}

// 指摘を渡し、渡した依頼を、成功して push した修正の実行で始めたことにする。
function handOffAndFix(
  reviewRunId: string,
  options: {
    readonly fixId?: string;
    readonly requestId?: string;
    readonly result?: string;
    readonly pushedSha?: string | null;
    readonly finishedAt?: Date | null;
  } = {},
) {
  const fixId = options.fixId ?? "run-fix";
  const requestId = options.requestId ?? "request-1";
  createSqliteReviewHandoffStore(db).handOff({
    runId: reviewRunId,
    pullRequestId: "PR_1",
    workItemId: "origin",
    originRunId: "run-origin",
    reviewedHeadSha: HEAD,
    entries: [
      {
        id: `entry-${requestId}`,
        kind: "review_finding",
        body: "Body",
        github: null,
        finding: {
          reviewRunId,
          index: 0,
          reviewedHeadSha: HEAD,
          label: "imo",
          depth: null,

          path: "a.ts",
          line: 1,
          title: "One",
        },
      },
    ],
    carried: [],
    newRequestId: requestId,
    maxEntries: 50,
    roundLimit: FINDING_FIX_LIMIT,
    at: NOW,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: fixId,
    workItemId: "origin",
    attempt: 2,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: NOW,
  });
  runs.update(fixId, {
    result: options.result === "failed" ? "failed" : "succeeded",
    pushedSha: options.pushedSha === undefined ? PUSHED : options.pushedSha,
    finishedAt:
      options.finishedAt === undefined ? FIX_FINISHED : options.finishedAt,
  });
  db.run(
    sql`UPDATE change_requests SET run_id = ${fixId} WHERE id = ${requestId}`,
  );
}

// 判断していない指摘のうち、値が正しいものだけ。
function undecided(): FixRereviewCandidate[] {
  return store
    .listUndecided()
    .flatMap((read) => (read.kind === "candidate" ? [read.candidate] : []));
}

describe("listUndecided", () => {
  test("returns the findings that a fix run carried and pushed", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);

    expect(undecided()).toEqual([
      {
        reviewRunId,
        reviewItemId: "review",
        reviewStatus: "reported",
        currentReview: true,
        pullRequest: {
          id: "PR_1",
          repository: "acme/blog",
          number: 7,
          url: "https://github.com/acme/blog/pull/7",
        },
        fixRun: { id: "run-fix", pushedSha: PUSHED, finishedAt: FIX_FINISHED },
        originStatus: "in_review",
        findingCount: 2,
        lightFix: {
          report: report(),
          previousFindingCount: 0,
          entries: [{ findingIndex: 0, answer: null }],
          resolvedConflict: false,
          relabelKept: false,
        },
      },
    ]);
  });

  test("does not return findings that no fix run has started yet", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    db.run(sql`UPDATE change_requests SET run_id = NULL`);

    expect(undecided()).toEqual([]);
  });

  test("does not return findings of a fix run that failed", () => {
    addOrigin();
    handOffAndFix(addReview(), { result: "failed" });

    expect(undecided()).toEqual([]);
  });

  test("does not return findings of a fix run that pushed nothing", () => {
    addOrigin();
    handOffAndFix(addReview(), { pushedSha: null });

    expect(undecided()).toEqual([]);
  });

  test("does not return findings of a fix run that has not finished", () => {
    addOrigin();
    handOffAndFix(addReview(), { finishedAt: null });

    expect(undecided()).toEqual([]);
  });

  test("does not return a review that handed nothing off", () => {
    addOrigin();
    const reviewRunId = addReview();
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${reviewRunId}, 'head_moved', 2, ${NOW.getTime()})`,
    );

    expect(undecided()).toEqual([]);
  });

  test("does not return a review that was decided", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    store.refuse({
      reviewRunId,
      fixRunId: "run-fix",
      reason: "setting_off",
      at: NOW,
    });

    expect(undecided()).toEqual([]);
  });

  test("does not return a deleted review item", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'review'`);

    expect(undecided()).toEqual([]);
  });

  test("takes the fix run that finished last when two carried the findings", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    // 指摘を運んだ2つ目の修正の実行を、同じ指摘の出どころに結ぶ。
    db.run(
      sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at) VALUES ('request-2', 'origin', 'run-origin', ${NOW.getTime()})`,
    );
    createSqliteRunRepository(db).add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-fix-2",
      workItemId: "origin",
      attempt: 3,
      repository: "acme/blog",
      branch: "feature/origin",
      startedAt: NOW,
    });
    createSqliteRunRepository(db).update("run-fix-2", {
      result: "succeeded",
      pushedSha: "c".repeat(40),
      finishedAt: new Date(FIX_FINISHED.getTime() + 1000),
    });
    db.run(
      sql`UPDATE change_requests SET run_id = 'run-fix-2' WHERE id = 'request-2'`,
    );
    db.run(
      sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES ('entry-carried', 'request-2', 0, 'review_finding', 'Body')`,
    );
    db.run(
      sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title) VALUES ('entry-carried', ${reviewRunId}, 0, ${HEAD}, 'must', 'One')`,
    );

    expect(undecided().map((entry) => entry.fixRun.id)).toEqual(["run-fix-2"]);
  });

  test("says the review is not the current one when a newer run exists", () => {
    addOrigin();
    handOffAndFix(addReview());
    addReview(2);

    expect(undecided().map((entry) => entry.currentReview)).toEqual([false]);
  });

  test("says the review is not the current one when the pull request belongs to another item", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(
      sql`UPDATE github_pull_requests SET work_item_id = 'origin' WHERE github_node_id = 'PR_1'`,
    );

    expect(undecided().map((entry) => entry.currentReview)).toEqual([false]);
  });

  test("has no origin status when the origin item was deleted", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'origin'`);

    expect(undecided().map((entry) => entry.originStatus)).toEqual([null]);
  });

  test("counts no finding when the report cannot be read", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(sql`UPDATE runs SET review_report = '{' WHERE id = 'run-review-1'`);

    expect(undecided().map((entry) => entry.findingCount)).toEqual([0]);
  });

  test("throws for a review item with an unknown status", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(sql`UPDATE work_items SET status = 'odd' WHERE id = 'review'`);

    expect(store.listUndecided()).toMatchObject([
      { kind: "invalid", reviewRunId: "run-review-1" },
    ]);
  });

  test("throws for an origin item with an unknown status", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(sql`UPDATE work_items SET status = 'odd' WHERE id = 'origin'`);

    expect(store.listUndecided()).toMatchObject([
      { kind: "invalid", reviewRunId: "run-review-1" },
    ]);
  });

  test("orders the findings by the end of the fix run", () => {
    addOrigin();
    handOffAndFix(addReview());
    // 2つ目の PR と、そのレビュー。修正の実行が、先に終わっている。
    db.run(
      sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at) VALUES ('PR_2', 'acme/blog', 'R_1', 8, 'https://github.com/acme/blog/pull/8', 'label', 'added', ${NOW.getTime()})`,
    );
    createSqliteWorkItemRepository(db).add(
      workItem("review-2", {
        kind: "review",
        source: "github_pull_request",
        status: "reported",
      }),
    );
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-review-b",
      workItemId: "review-2",
      attempt: 1,
      repository: "acme/blog",
      branch: "review/b",
      startedAt: NOW,
    });
    runs.update("run-review-b", {
      result: "succeeded",
      finishedAt: NOW,
      reviewReport: report(),
    });
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-b', 'run-review-b', 'PR_2', ${HEAD}, 'me', ${HEAD}, 'executing', 'label', 'others', 0, ${NOW.getTime()})`,
    );
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES ('run-review-b', 'handed_off', 2, ${NOW.getTime()})`,
    );
    db.run(
      sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at) VALUES ('request-b', 'origin', 'run-origin', ${NOW.getTime()})`,
    );
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-fix-b",
      workItemId: "origin",
      attempt: 3,
      repository: "acme/blog",
      branch: "feature/origin",
      startedAt: NOW,
    });
    runs.update("run-fix-b", {
      result: "succeeded",
      pushedSha: "d".repeat(40),
      finishedAt: new Date(FIX_FINISHED.getTime() - 1000),
    });
    db.run(
      sql`UPDATE change_requests SET run_id = 'run-fix-b' WHERE id = 'request-b'`,
    );
    db.run(
      sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES ('entry-b', 'request-b', 0, 'review_finding', 'Body')`,
    );
    db.run(
      sql`INSERT INTO review_finding_handoffs (entry_id, review_run_id, finding_index, reviewed_head_sha, label, title) VALUES ('entry-b', 'run-review-b', 0, ${HEAD}, 'must', 'One')`,
    );

    expect(undecided().map((entry) => entry.fixRun.id)).toEqual([
      "run-fix-b",
      "run-fix",
    ]);
  });
});

describe("findUndecided", () => {
  test("returns the finding of the review run", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);

    expect(store.findUndecided(reviewRunId)?.fixRun.id).toBe("run-fix");
  });

  test("returns nothing for a finding that was decided", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    store.refuse({
      reviewRunId,
      fixRunId: "run-fix",
      reason: "approved",
      at: NOW,
    });

    expect(store.findUndecided(reviewRunId)).toBeUndefined();
  });

  test("throws for a row whose value is not valid", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    db.run(sql`UPDATE work_items SET status = 'odd' WHERE id = 'review'`);

    expect(() => store.findUndecided(reviewRunId)).toThrow(
      "Invalid fix re-review row run-review-1: review_status invalid_value",
    );
  });
});

describe("refuse", () => {
  test("writes the reason and the fix run", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);

    const written = store.refuse({
      reviewRunId,
      fixRunId: "run-fix",
      reason: "head_moved",
      at: NOW,
    });

    expect(written).toBe(true);
    expect(
      db.values(
        sql`SELECT fix_rereview_outcome, fix_rereview_run_id, fix_rereview_decided_at FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
    ).toEqual([["head_moved", "run-fix", NOW.getTime()]]);
  });

  test("writes nothing the second time", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    const input = {
      reviewRunId,
      fixRunId: "run-fix",
      reason: "head_moved",
      at: NOW,
    } as const;
    store.refuse(input);

    expect(store.refuse({ ...input, reason: "approved" })).toBe(false);
  });

  test("keeps the first reason", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    const input = {
      reviewRunId,
      fixRunId: "run-fix",
      reason: "head_moved",
      at: NOW,
    } as const;
    store.refuse(input);
    store.refuse({ ...input, reason: "approved" });

    expect(
      db.values(
        sql`SELECT fix_rereview_outcome FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
    ).toEqual([["head_moved"]]);
  });

  test("writes nothing for a review that handed nothing off", () => {
    addOrigin();
    const reviewRunId = addReview();
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${reviewRunId}, 'head_moved', 2, ${NOW.getTime()})`,
    );

    expect(
      store.refuse({
        reviewRunId,
        fixRunId: "run-origin",
        reason: "approved",
        at: NOW,
      }),
    ).toBe(false);
  });
});

describe("start", () => {
  function start(reviewRunId: string) {
    return store.start({
      reviewRunId,
      fixRunId: "run-fix",
      reviewItemId: "review",
      pullRequestId: "PR_1",
      at: FIX_FINISHED,
    });
  }

  test("moves the review item back to todo", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);

    const result = start(reviewRunId);

    expect(result).toBe("started");
    expect(
      db.values(
        sql`SELECT status, finished_at FROM work_items WHERE id = 'review'`,
      ),
    ).toEqual([["todo", null]]);
  });

  test("writes the history with the reason rereview, moved by the factory", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    start(reviewRunId);

    expect(
      db.values(
        sql`SELECT from_status, to_status, actor, reason FROM work_item_status_changes WHERE work_item_id = 'review'`,
      ),
    ).toEqual([["reported", "todo", "factory", "rereview"]]);
  });

  test("marks the pull request as waiting for a re-review after a fix", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    start(reviewRunId);

    expect(
      db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests WHERE github_node_id = 'PR_1'`,
      ),
    ).toEqual([["fix"]]);
  });

  test("writes the decision with the fix run", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    start(reviewRunId);

    expect(
      db.values(
        sql`SELECT fix_rereview_outcome, fix_rereview_run_id, fix_rereview_decided_at FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
    ).toEqual([["started", "run-fix", FIX_FINISHED.getTime()]]);
  });

  test("starts only once", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    start(reviewRunId);

    expect(start(reviewRunId)).toBe("already");
  });

  test("writes nothing when the decision is already there", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    store.refuse({
      reviewRunId,
      fixRunId: "run-fix",
      reason: "approved",
      at: NOW,
    });

    expect(start(reviewRunId)).toBe("already");
  });

  test("writes nothing when the review item is no longer waiting for a reader", () => {
    addOrigin();
    const reviewRunId = addReview(1, "todo");
    handOffAndFix(reviewRunId);

    expect(start(reviewRunId)).toBe("item_moved");
  });

  test("leaves the decision empty when the review item moved", () => {
    addOrigin();
    const reviewRunId = addReview(1, "todo");
    handOffAndFix(reviewRunId);
    start(reviewRunId);

    expect(
      db.values(
        sql`SELECT fix_rereview_outcome FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
    ).toEqual([[null]]);
  });
});

describe("the facts for skipping the re-review", () => {
  function facts() {
    return undecided()[0]?.lightFix;
  }

  // 渡した指摘に、修正の実行が答えたことにする。
  function reply(kind: string) {
    db.run(sql`UPDATE change_request_entries SET reply_kind = ${kind}`);
  }

  test.each([
    ["fix", "fixed"],
    ["decline", "declined"],
    ["answer", null],
  ] as const)("tells what the fix run answered (%s)", (kind, answer) => {
    addOrigin();
    handOffAndFix(addReview());
    reply(kind);

    expect(facts()?.entries).toEqual([{ findingIndex: 0, answer }]);
  });

  test("does not take a reply that was not written at a limit as a fix", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(
      sql`UPDATE change_request_entries SET reply_kind = 'fix', reply_body = ${limitedReplyBody("budget_exceeded")}`,
    );

    expect(facts()?.entries).toEqual([{ findingIndex: 0, answer: null }]);
  });

  test("gives no position to what is not a finding of the review", () => {
    addOrigin();
    handOffAndFix(addReview());
    reply("fix");
    db.run(
      sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body, reply_kind) VALUES ('entry-human', 'request-1', 1, 'screen', 'Rename it', 'fix')`,
    );

    expect(facts()?.entries).toContainEqual({
      findingIndex: null,
      answer: "fixed",
    });
  });

  test("says that the fix run resolved a conflict", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(
      sql`UPDATE runs SET conflict_head_sha = ${HEAD} WHERE id = 'run-fix'`,
    );

    expect(facts()?.resolvedConflict).toBe(true);
  });

  // 解消だけの実行が、`headSha` から PR の先頭を進めたことにする。
  function addResolution(headSha: string) {
    const runs = createSqliteRunRepository(db);
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: "run-resolution",
      workItemId: "origin",
      attempt: 3,
      repository: "acme/blog",
      branch: "feature/origin",
      startedAt: FIX_FINISHED,
    });
    runs.update("run-resolution", {
      result: "succeeded",
      prNumber: 7,
      conflictHeadSha: headSha,
      pushedSha: "c".repeat(40),
    });
    db.run(
      sql`UPDATE runs SET origin_run_id = 'run-origin' WHERE id = 'run-resolution'`,
    );
    db.run(
      sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id) VALUES ('request-resolution', 'origin', 'run-origin', 1, 'run-resolution')`,
    );
    db.run(
      sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES ('entry-resolution', 'request-resolution', 0, 'auto_conflict', 'Resolve')`,
    );
  }

  test("says that a conflict was resolved after the push of the fix run", () => {
    addOrigin();
    handOffAndFix(addReview());
    addResolution(PUSHED);

    expect(facts()?.resolvedConflict).toBe(true);
  });

  test("does not count a conflict that was resolved before the fix run", () => {
    addOrigin();
    handOffAndFix(addReview());
    addResolution(HEAD);

    expect(facts()?.resolvedConflict).toBe(false);
  });

  test("says that the label was put on again during the run", () => {
    addOrigin();
    handOffAndFix(addReview());
    db.run(
      sql`UPDATE github_pull_requests SET relabel_pending_at = ${NOW.getTime()} WHERE github_node_id = 'PR_1'`,
    );

    expect(facts()?.relabelKept).toBe(true);
  });

  test("counts no finding before a review that was not given one", () => {
    addOrigin();
    handOffAndFix(addReview());

    expect(facts()?.previousFindingCount).toBe(0);
  });

  // 前のレビューの結果を渡した再レビューの報告にする。
  function followUp(reviewId: string) {
    addOrigin();
    addReview();
    const second = addReview(2);
    createSqliteRunRepository(db).update(second, {
      reviewReport: { ...report(), previous: { reviewId, verdicts: [] } },
    });
    handOffAndFix(second);
  }

  test("counts the findings of the review before", () => {
    followUp("review-run-review-1");

    expect(facts()?.previousFindingCount).toBe(2);
  });

  test("cannot count the findings of a review that is gone", () => {
    followUp("review-gone");

    expect(facts()?.previousFindingCount).toBeNull();
  });

  test("has no report when it cannot be read", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    db.run(
      sql`UPDATE runs SET review_report = 'broken' WHERE id = ${reviewRunId}`,
    );

    expect(facts()).toMatchObject({ report: null, previousFindingCount: null });
  });
});

describe("finishWithoutRereview", () => {
  function finish(reviewRunId: string) {
    return store.finishWithoutRereview({
      reviewRunId,
      fixRunId: "run-fix",
      reviewItemId: "review",
      at: FIX_FINISHED,
    });
  }

  test("finishes the review item", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);

    const result = finish(reviewRunId);

    expect({
      result,
      item: db.values(
        sql`SELECT status, finished_at FROM work_items WHERE id = 'review'`,
      ),
    }).toEqual({
      result: "finished",
      item: [["done", FIX_FINISHED.getTime()]],
    });
  });

  test("writes the history with its own reason, moved by the factory", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    finish(reviewRunId);

    expect(
      db.values(
        sql`SELECT from_status, to_status, actor, reason FROM work_item_status_changes WHERE work_item_id = 'review'`,
      ),
    ).toEqual([["reported", "done", "factory", "review_nits_fixed"]]);
  });

  test("writes the decision with the fix run", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    finish(reviewRunId);

    expect(
      db.values(
        sql`SELECT fix_rereview_outcome, fix_rereview_run_id, fix_rereview_decided_at FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
    ).toEqual([["nits_fixed", "run-fix", FIX_FINISHED.getTime()]]);
  });

  test("leaves the pull request without a re-review to receive", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    finish(reviewRunId);

    expect(
      db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests WHERE github_node_id = 'PR_1'`,
      ),
    ).toEqual([[null]]);
  });

  test("finishes only once", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    finish(reviewRunId);

    expect(finish(reviewRunId)).toBe("already");
  });

  test("writes nothing when the review item moved", () => {
    addOrigin();
    const reviewRunId = addReview(1, "todo");
    handOffAndFix(reviewRunId);

    const result = finish(reviewRunId);

    expect({
      result,
      decision: db.values(
        sql`SELECT fix_rereview_outcome FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
    }).toEqual({ result: "item_moved", decision: [[null]] });
  });
});

// 指摘を直した後に、再レビューを省いて完了にしたタスクを足す。
function skipRereview(): string {
  addOrigin();
  const reviewRunId = addReview();
  handOffAndFix(reviewRunId);
  store.finishWithoutRereview({
    reviewRunId,
    fixRunId: "run-fix",
    reviewItemId: "review",
    at: FIX_FINISHED,
  });
  return reviewRunId;
}

describe("findSkipped", () => {
  test("returns the review that was finished without a re-review", () => {
    const reviewRunId = skipRereview();

    expect(store.findSkipped("review")).toEqual({
      reviewRunId,
      reviewItemId: "review",
      currentReview: true,
      pullRequest: {
        id: "PR_1",
        repository: "acme/blog",
        number: 7,
        url: "https://github.com/acme/blog/pull/7",
      },
      fixRun: { id: "run-fix", pushedSha: PUSHED },
      pullRequestEnded: false,
    });
  });

  test("returns nothing for a review whose re-review was not skipped", () => {
    addOrigin();
    handOffAndFix(addReview());

    expect(store.findSkipped("review")).toBeUndefined();
  });

  test("returns nothing for an item that is done for another reason", () => {
    skipRereview();
    db.run(
      sql`UPDATE work_item_status_changes SET reason = 'review_clean' WHERE work_item_id = 'review'`,
    );

    expect(store.findSkipped("review")).toBeUndefined();
  });

  test("returns nothing for a deleted item", () => {
    skipRereview();
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'review'`);

    expect(store.findSkipped("review")).toBeUndefined();
  });

  test("returns nothing when the fix run is gone", () => {
    skipRereview();
    db.run(sql`UPDATE review_handoffs SET fix_rereview_run_id = NULL`);

    expect(store.findSkipped("review")).toBeUndefined();
  });

  test("returns nothing when the fix run has no pushed commit", () => {
    skipRereview();
    db.run(sql`UPDATE runs SET pushed_sha = NULL WHERE id = 'run-fix'`);

    expect(store.findSkipped("review")).toBeUndefined();
  });

  test("says the review is not the current one when the pull request belongs to another item", () => {
    skipRereview();
    createSqliteWorkItemRepository(db).add(workItem("another"));
    db.run(sql`UPDATE github_pull_requests SET work_item_id = 'another'`);

    expect(store.findSkipped("review")?.currentReview).toBe(false);
  });

  test("says the review is not the current one when a newer run exists", () => {
    skipRereview();
    addReview(2, "done");

    expect(store.findSkipped("review")?.currentReview).toBe(false);
  });

  test.each(["pr_merged", "pr_closed"])(
    "says the pull request ended after the factory took that in (%s)",
    (reason) => {
      skipRereview();
      db.run(
        sql`INSERT INTO work_item_status_changes (work_item_id, from_status, to_status, actor, reason, changed_at) VALUES ('origin', 'in_review', 'done', 'factory', ${reason}, ${FIX_FINISHED.getTime()})`,
      );

      expect(store.findSkipped("review")?.pullRequestEnded).toBe(true);
    },
  );
});

describe("restart", () => {
  function restart(reviewRunId: string) {
    return store.restart({
      reviewRunId,
      fixRunId: "run-fix",
      reviewItemId: "review",
      pullRequestId: "PR_1",
      at: new Date(FIX_FINISHED.getTime() + 1000),
    });
  }

  test("moves the finished item back to todo and waits for a re-review after a fix", () => {
    const reviewRunId = skipRereview();

    const result = restart(reviewRunId);

    expect({
      result,
      item: db.values(
        sql`SELECT status, finished_at FROM work_items WHERE id = 'review'`,
      ),
      decision: db.values(
        sql`SELECT fix_rereview_outcome, fix_rereview_run_id FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
      trigger: db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests WHERE github_node_id = 'PR_1'`,
      ),
    }).toEqual({
      result: "started",
      item: [["todo", null]],
      decision: [["started", "run-fix"]],
      trigger: [["fix"]],
    });
  });

  test("writes the history with its own reason, moved by a person", () => {
    restart(skipRereview());

    expect(
      db.values(
        sql`SELECT from_status, to_status, actor, reason FROM work_item_status_changes WHERE work_item_id = 'review' ORDER BY id DESC LIMIT 1`,
      ),
    ).toEqual([["done", "todo", "human", "rereview_requested"]]);
  });

  test("starts only once", () => {
    const reviewRunId = skipRereview();
    restart(reviewRunId);

    expect(restart(reviewRunId)).toBe("already");
  });

  test("leaves no skipped re-review to ask for again", () => {
    restart(skipRereview());

    expect({
      skipped: store.findSkipped("review"),
      undecided: undecided(),
    }).toEqual({ skipped: undefined, undecided: [] });
  });

  test("writes nothing when the item is no longer done", () => {
    const reviewRunId = skipRereview();
    db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = 'review'`);

    const result = restart(reviewRunId);

    expect({
      result,
      item: db.values(sql`SELECT status FROM work_items WHERE id = 'review'`),
      decision: db.values(
        sql`SELECT fix_rereview_outcome, fix_rereview_run_id FROM review_handoffs WHERE run_id = ${reviewRunId}`,
      ),
      trigger: db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests WHERE github_node_id = 'PR_1'`,
      ),
      history: db.values(
        sql`SELECT reason FROM work_item_status_changes WHERE work_item_id = 'review' AND reason = 'rereview_requested'`,
      ),
    }).toEqual({
      result: "item_moved",
      item: [["reported"]],
      decision: [["nits_fixed", "run-fix"]],
      trigger: [[null]],
      history: [],
    });
  });
});

describe("listByWorkItem", () => {
  test("says pending while the fix run pushed and nothing was decided", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);

    expect(store.listByWorkItem("review")).toEqual(
      new Map([[reviewRunId, { kind: "pending" }]]),
    );
  });

  test("says nothing while no fix run pushed", () => {
    addOrigin();
    handOffAndFix(addReview(), { result: "failed" });

    expect(store.listByWorkItem("review")).toEqual(new Map());
  });

  test("says what was decided", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    store.refuse({
      reviewRunId,
      fixRunId: "run-fix",
      reason: "approved",
      at: NOW,
    });

    expect(store.listByWorkItem("review")).toEqual(
      new Map([[reviewRunId, { kind: "decided", outcome: "approved" }]]),
    );
  });

  test("says nothing for a review that handed nothing off", () => {
    addOrigin();
    const reviewRunId = addReview();
    db.run(
      sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${reviewRunId}, 'head_moved', 2, ${NOW.getTime()})`,
    );

    expect(store.listByWorkItem("review")).toEqual(new Map());
  });

  test("tells a decision with an unknown value apart and keeps the other runs", () => {
    addOrigin();
    const reviewRunId = addReview();
    handOffAndFix(reviewRunId);
    db.run(
      sql`UPDATE review_handoffs SET fix_rereview_outcome = 'odd' WHERE run_id = ${reviewRunId}`,
    );

    const laterRunId = addReview(2);
    handOffAndFix(laterRunId, { fixId: "run-fix-2", requestId: "request-2" });

    expect(store.listByWorkItem("review")).toEqual(
      new Map<string, FixRereviewState>([
        [
          reviewRunId,
          {
            kind: "invalid",
            error: new Error(
              "Invalid fix re-review row run-review-1: fix_rereview_outcome invalid_value",
            ),
          },
        ],
        [laterRunId, { kind: "pending" }],
      ]),
    );
  });
});
