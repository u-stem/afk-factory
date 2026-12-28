import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { PullRequestLocation } from "@/server/application/ports/pull-request-intake-store";
import {
  createResolveReviewOrigin,
  type ReviewOriginResolver,
} from "@/server/application/resolve-review-origin";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-09T13:00:00.000Z");
const LATER = new Date("2026-12-09T14:00:00.000Z");
const HEAD = "a".repeat(40);

const REPORT: ReviewReport = {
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
      body: "Body.",
      checked: [],
    },
    {
      path: "b.ts",
      line: 2,
      label: "nits",
      depth: null,
      aspect: null,
      title: "Two",
      body: "Body.",
      checked: [],
    },
  ],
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
};

let db: AppDatabase;
let resolver: ReviewOriginResolver;

beforeEach(() => {
  db = openTestDatabase();
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: NOW, updatedAt: NOW });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: NOW,
  });
  resolver = createResolveReviewOrigin({
    repository: createSqliteWorkItemRepository(db),
    runs: createSqliteRunRepository(db),
    pullRequests: createSqlitePullRequestIntakeStore(db),
    issues: createSqliteIssueIntakeStore(db, () => {}),
    products,
  });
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
    productId: "p1",
    repository: null,
    source: "ui",
    status: "in_review",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

// ファクトリーが PR を作った、確認待ちのタスクを足す。
function addOrigin(
  id: string,
  options: {
    runId?: string;
    repository?: string;
    prNumber?: number;
    startedAt?: Date;
  } = {},
) {
  createSqliteWorkItemRepository(db).add(workItem(id));
  addRun(id, options.runId ?? `run-${id}`, options);
}

// タスクの実行を足し、PR を付ける。
function addRun(
  workItemId: string,
  runId: string,
  options: {
    repository?: string;
    prNumber?: number;
    startedAt?: Date;
    attempt?: number;
  } = {},
) {
  const runs = createSqliteRunRepository(db);
  const prNumber = options.prNumber ?? 7;
  const repository = options.repository ?? "acme/blog";
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId,
    attempt: options.attempt ?? 1,
    repository,
    branch: `feature/${runId}`,
    startedAt: options.startedAt ?? NOW,
  });
  runs.update(runId, {
    result: "succeeded",
    prNumber,
    prUrl: `https://github.com/${repository}/pull/${prNumber}`,
  });
}

function pullRequest(
  overrides: Partial<PullRequestLocation> = {},
): PullRequestLocation {
  return {
    id: "PR_1",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 7,
    url: "https://github.com/acme/blog/pull/7",
    ...overrides,
  };
}

// ラベルを付けた PR を、レビューのタスクにする。
function addReview(
  id: string,
  options: {
    pullRequest?: PullRequestLocation;
    status?: string;
    report?: ReviewReport;
  } = {},
) {
  createSqlitePullRequestIntakeStore(db).addItem({
    item: workItem(id, {
      kind: "review",
      source: "github_pull_request",
      status: "todo",
    }),
    pullRequest: options.pullRequest ?? pullRequest(),
    triggeredAt: NOW,
    headSha: HEAD,
    at: NOW,
  });
  db.run(
    sql`UPDATE work_items SET status = ${options.status ?? "reported"} WHERE id = ${id}`,
  );
  if (options.report !== undefined) addReviewRun(id, options.report);
}

// レビューの実行と、その実行の報告を足す。
function addReviewRun(
  workItemId: string,
  report: ReviewReport,
  pullRequestId = "PR_1",
) {
  const runs = createSqliteRunRepository(db);
  const runId = `run-review-${workItemId}`;
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId,
    attempt: 1,
    repository: "acme/blog",
    branch: `review/${runId}`,
    startedAt: NOW,
  });
  runs.update(runId, { result: "succeeded", reviewReport: report });
  db.run(
    sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES (${`review-${workItemId}`}, ${runId}, ${pullRequestId}, ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
  );
}

function reviewOfOrigin(id: string) {
  const items = createSqliteWorkItemRepository(db);
  const item = items.findById(id);
  if (item === undefined) throw new Error(`No work item ${id}`);
  return resolver.reviewOf(
    item,
    createSqliteRunRepository(db).listByWorkItem(id),
  );
}

function originOfReview(id: string) {
  return resolver.originItemOf(
    createSqlitePullRequestIntakeStore(db).findByWorkItem(id),
  );
}

describe("an item and the review of its pull request", () => {
  test("link the origin item to the review", () => {
    addOrigin("origin");
    addReview("review", { report: REPORT });

    expect(reviewOfOrigin("origin")).toEqual({
      id: "review",
      number: 2,
      status: "reported",
      findingCount: 2,
      rereviewPending: false,
    });
  });

  test("link the review to the origin item", () => {
    addOrigin("origin");
    addReview("review", { report: REPORT });

    expect(originOfReview("review")).toEqual({
      id: "origin",
      number: 1,
      title: "Title of origin",
    });
  });

  test("do not link when the review is of a pull request that the factory did not make", () => {
    addOrigin("origin", { prNumber: 8 });
    addReview("review");

    expect([reviewOfOrigin("origin"), originOfReview("review")]).toEqual([
      null,
      null,
    ]);
  });

  test("do not link when the pull request has the same number in another repository", () => {
    addOrigin("origin");
    addReview("review", {
      pullRequest: pullRequest({
        repository: "acme/other",
        repositoryId: "R_2",
        url: "https://github.com/acme/other/pull/7",
      }),
    });

    expect([reviewOfOrigin("origin"), originOfReview("review")]).toEqual([
      null,
      null,
    ]);
  });

  test("do not link when the repository was recreated with another id under the same name", () => {
    addOrigin("origin");
    addReview("review", {
      pullRequest: pullRequest({ repositoryId: "R_2" }),
    });

    expect([reviewOfOrigin("origin"), originOfReview("review")]).toEqual([
      null,
      null,
    ]);
  });

  test("do not link when the Issue of the item was in a repository with another id", () => {
    db.run(sql`UPDATE repositories SET github_id = NULL`);
    addOrigin("origin");
    db.run(
      sql`INSERT INTO github_issues (github_node_id, repository_full_name, repository_github_id, number, url, disposition, work_item_id, decided_at)
          VALUES ('I_1', 'acme/blog', 'R_1', 3, 'https://github.com/acme/blog/issues/3', 'added', 'origin', ${NOW.getTime()})`,
    );
    addReview("review", {
      pullRequest: pullRequest({ repositoryId: "R_2" }),
    });

    expect([reviewOfOrigin("origin"), originOfReview("review")]).toEqual([
      null,
      null,
    ]);
  });

  test("link on the name and the number when neither side knows the id of the other", () => {
    db.run(sql`UPDATE repositories SET github_id = NULL`);
    addOrigin("origin");
    addReview("review", {
      pullRequest: pullRequest({ repositoryId: "R_2" }),
    });

    expect([
      reviewOfOrigin("origin")?.id,
      originOfReview("review")?.id,
    ]).toEqual(["review", "origin"]);
  });

  test("do not link the item to the review of a pull request that it moved on from", () => {
    addOrigin("origin");
    addReview("review");
    addRun("origin", "run-origin-2", {
      prNumber: 9,
      startedAt: LATER,
      attempt: 2,
    });

    expect(reviewOfOrigin("origin")).toBeNull();
  });

  test("link the review back to the item that moved on to another pull request", () => {
    addOrigin("origin");
    addReview("review");
    addRun("origin", "run-origin-2", {
      prNumber: 9,
      startedAt: LATER,
      attempt: 2,
    });

    expect(originOfReview("review")?.id).toBe("origin");
  });

  test("do not link to an origin item that was deleted", () => {
    addOrigin("origin");
    addReview("review");
    createSqliteWorkItemRepository(db).markDeleted("origin", NOW);

    expect(originOfReview("review")).toBeNull();
  });

  test("do not link to a review item that was deleted", () => {
    addOrigin("origin");
    addReview("review");
    createSqliteWorkItemRepository(db).markDeleted("review", NOW);

    expect(reviewOfOrigin("origin")).toBeNull();
  });

  test("link the origin item to the newest of two reviews of the pull request", () => {
    addOrigin("origin");
    addReview("review", { report: REPORT });
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'review'`);
    createSqlitePullRequestIntakeStore(db).relabel("PR_1", {
      triggeredAt: LATER,
      headSha: HEAD,
      at: LATER,
      replacement: workItem("review-2", {
        kind: "review",
        source: "github_pull_request",
        status: "todo",
        createdAt: LATER,
      }),
    });

    expect(reviewOfOrigin("origin")).toMatchObject({
      id: "review-2",
      status: "todo",
      findingCount: null,
    });
  });

  test("link both reviews of the pull request back to the origin item", () => {
    addOrigin("origin");
    addReview("review", { report: REPORT });
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'review'`);
    createSqlitePullRequestIntakeStore(db).relabel("PR_1", {
      triggeredAt: LATER,
      headSha: HEAD,
      at: LATER,
      replacement: workItem("review-2", {
        kind: "review",
        source: "github_pull_request",
        status: "todo",
        createdAt: LATER,
      }),
    });

    expect([
      originOfReview("review")?.id,
      originOfReview("review-2")?.id,
    ]).toEqual(["origin", "origin"]);
  });

  test("link the origin item to the older review when the newer one was deleted", () => {
    addOrigin("origin");
    addReview("review", { report: REPORT });
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'review'`);
    createSqlitePullRequestIntakeStore(db).relabel("PR_1", {
      triggeredAt: LATER,
      headSha: HEAD,
      at: LATER,
      replacement: workItem("review-2", {
        kind: "review",
        source: "github_pull_request",
        status: "todo",
        createdAt: LATER,
      }),
    });
    createSqliteWorkItemRepository(db).markDeleted("review-2", LATER);

    expect(reviewOfOrigin("origin")?.id).toBe("review");
  });

  test("say that a waiting review waits for a re-review", () => {
    addOrigin("origin");
    addReview("review", { status: "todo", report: REPORT });
    db.run(sql`UPDATE github_pull_requests SET rereview_trigger = 'reply'`);

    expect(reviewOfOrigin("origin")).toMatchObject({
      status: "todo",
      findingCount: null,
      rereviewPending: true,
    });
  });
});
