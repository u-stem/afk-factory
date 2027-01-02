import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  PostTarget,
  ReviewPostStore,
} from "@/server/application/ports/review-post-store";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  composeFindingComment,
  type ReadBackComment,
} from "@/server/domain/review-post";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-11T09:00:00.000Z");
const LATER = new Date("2026-12-11T09:10:00.000Z");
const FINISHED = new Date("2026-12-11T08:00:00.000Z");
const HEAD = "a".repeat(40);

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "The change reads the cache twice.",
  findings: [],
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
let store: ReviewPostStore;

// タスク `item-1`(PR_1)に、成功で終わった実行 `run-1` と、そのレビューの記録 `review-1` を足す。タスクは確認待ち。
function addReview(
  suffix = "1",
  options: {
    readonly run?: "succeeded" | "failed";
    readonly report?: ReviewReport;
    readonly createdAt?: Date;
  } = {},
) {
  const itemId = `item-${suffix}`;
  const runId = `run-${suffix}`;
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: itemId,
      title: `acme/blog#${suffix} のレビュー`,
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
      id: `PR_${suffix}`,
      repository: "acme/blog",
      repositoryId: "R_1",
      number: Number(suffix),
      url: `https://github.com/acme/blog/pull/${suffix}`,
    },
    triggeredAt: NOW,
    headSha: HEAD,
    at: NOW,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: runId,
    workItemId: itemId,
    attempt: 1,
    repository: "acme/blog",
    branch: `chore/afk-${suffix}`,
    startedAt: new Date(FINISHED.getTime() - 60_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update(runId, {
    result: options.run ?? "succeeded",
    finishedAt: FINISHED,
    reviewReport: options.report ?? REPORT,
  });
  createSqlitePullRequestReviewStore(db).record({
    id: `review-${suffix}`,
    pullRequestId: `PR_${suffix}`,
    runId,
    headSha: HEAD,
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: "read_only",
    allowedMode: "read_only",
    trigger: "label",
    draftPolicy: "others",
    createdAt: options.createdAt ?? FINISHED,
  });
  db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = ${itemId}`);
}

// 行のコメントを読み戻した結果。本文は、投稿 `post-1` の、位置 `index` の指摘のコメントと同じ印を持つ。
function commentAt(
  nodeId: string,
  index = 0,
  path = "src/a.ts",
  postId = "post-1",
): ReadBackComment {
  return {
    nodeId,
    path,
    body: composeFindingComment({
      label: "imo",
      depth: null,

      title: "t",
      body: "b",
      checked: [],
      postId,
      index,
    }),
  };
}

function target(suffix = "1", postId = `post-${suffix}`): PostTarget {
  return { reviewId: `review-${suffix}`, postId };
}

function postRow(suffix = "1") {
  return db.values(
    sql`SELECT state, reason, attempts, draft, github_review_id, github_node_id, review_url, status_state, comments_read FROM pull_request_review_posts WHERE review_id = ${`review-${suffix}`}`,
  )[0];
}

function postable(): string[] {
  return store.listPostable(() => {}).map((review) => review.reviewId);
}

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteReviewPostStore(db);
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
});

afterEach(() => {
  db.$client.close();
});

describe("enabledAt and disable", () => {
  test("writes the time on the first call and keeps it", () => {
    store.enabledAt(NOW);

    expect(store.enabledAt(LATER)).toEqual(NOW);
  });

  test("forgets the time when posting is switched off", () => {
    store.enabledAt(NOW);
    store.disable();

    expect(store.enabledAt(LATER)).toEqual(LATER);
  });
});

describe("listPostable", () => {
  test("returns a review that has a report and no record of posting", () => {
    addReview();

    expect(store.listPostable(() => {})).toEqual([
      {
        reviewId: "review-1",
        runId: "run-1",
        workItemId: "item-1",
        pullRequestId: "PR_1",
        repository: "acme/blog",
        repositoryId: "R_1",
        number: 1,
        headSha: HEAD,
        viewerLogin: "me",
        mode: "read_only",
        draftPolicy: "others",
        unreadFiles: null,
        reads: {
          started: 0,
          audited: 0,
          reads: 0,
          matched: 0,
          outside: 0,
          unconfirmed: 0,
          unknown: 0,
        },
        report: REPORT,
        previousFindings: null,
        startedAt: new Date(FINISHED.getTime() - 60_000),
        finishedAt: FINISHED,
        requestedAt: null,
        post: null,
        postId: null,
      },
    ]);
  });

  describe("the number of the previous findings", () => {
    // 前のレビュー `review-1` の結果を渡された再レビューの報告。
    const REREVIEW: ReviewReport = {
      ...REPORT,
      previous: { reviewId: "review-1", verdicts: [] },
    };
    const FINDING: ReviewReport["findings"][number] = {
      path: null,
      line: null,
      label: "imo",
      depth: null,
      aspect: null,
      title: "t",
      body: "b",
      checked: [],
    };
    const countOfRereview = () =>
      store
        .listPostable(() => {})
        .find(({ reviewId }) => reviewId === "review-2")?.previousFindings;

    test("is the number of the findings of the review that was shown", () => {
      addReview("1", { report: { ...REPORT, findings: [FINDING, FINDING] } });
      addReview("2", { report: REREVIEW });

      expect(countOfRereview()).toBe(2);
    });

    test("is null when the report of that review cannot be read", () => {
      addReview("1");
      addReview("2", { report: REREVIEW });
      db.run(sql`UPDATE runs SET review_report = '{' WHERE id = 'run-1'`);

      expect(countOfRereview()).toBeNull();
    });

    test("is null when there is no such review", () => {
      addReview("2", { report: REREVIEW });

      expect(countOfRereview()).toBeNull();
    });
  });

  test("returns the reviews in the order that they finished", () => {
    addReview("2");
    addReview("1");
    createSqliteRunRepository(db).update("run-2", {
      finishedAt: new Date(FINISHED.getTime() + 1000),
    });

    expect(postable()).toEqual(["review-1", "review-2"]);
  });

  test("leaves out a review whose run failed", () => {
    addReview("1", { run: "failed" });

    expect(postable()).toEqual([]);
  });

  test("leaves out a review whose report cannot be read", () => {
    addReview();
    db.run(sql`UPDATE runs SET review_report = '{'`);

    expect(postable()).toEqual([]);
  });

  test("leaves out a review whose item is deleted", () => {
    addReview();
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect(postable()).toEqual([]);
  });

  test.each(["todo", "running", "failed", "canceled", "on_hold"])(
    "leaves out a review whose item is %s",
    (status) => {
      addReview();
      db.run(sql`UPDATE work_items SET status = ${status}`);

      expect(postable()).toEqual([]);
    },
  );

  test("returns a review whose item is done", () => {
    addReview();
    db.run(sql`UPDATE work_items SET status = 'done'`);

    expect(postable()).toEqual(["review-1"]);
  });

  test("leaves out the review of a run that a newer run replaced", () => {
    addReview();
    createSqliteRunRepository(db).add({
      id: "run-new",
      workItemId: "item-1",
      attempt: 2,
      repository: "acme/blog",
      branch: "chore/afk-1",
      startedAt: NOW,
      extensionRepository: null,
      extensionSha: null,
    });

    expect(postable()).toEqual([]);
  });

  // 修正の後の再レビューでも同じ。書けずに試し直しを待っていた投稿は、再レビューの実行が足されると、もう試さない。
  test.each(["waiting_pending_review", "failed", "unknown"])(
    "no longer retries the post in the state %s once a re-review run replaced the run",
    (state) => {
      addReview();
      store.settle(target(), { state: "held", reason: "local_path" }, NOW);
      db.run(sql`UPDATE pull_request_review_posts SET state = ${state}`);
      createSqliteRunRepository(db).add({
        id: "run-rereview",
        workItemId: "item-1",
        attempt: 2,
        repository: "acme/blog",
        branch: "chore/afk-1",
        startedAt: NOW,
        extensionRepository: null,
        extensionSha: null,
      });

      expect(postable()).toEqual([]);
    },
  );

  test.each([
    ["waiting_pending_review", true],
    ["failed", true],
    ["unknown", true],
    ["posting", false],
    ["posted", false],
    ["posted_draft", false],
    ["held", false],
    ["skipped", false],
  ])("for a record in the state %s, listing is %s", (state, listed) => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);
    db.run(sql`UPDATE pull_request_review_posts SET state = ${state}`);

    expect(postable().length === 1).toBe(listed);
  });

  test("returns the record of posting with the review", () => {
    addReview();
    store.settle(
      target(),
      { state: "waiting_pending_review", reason: null },
      NOW,
    );

    const review = store.listPostable(() => {})[0];
    expect({ postId: review?.postId, post: review?.post }).toEqual({
      postId: "post-1",
      post: expect.objectContaining({
        state: "waiting_pending_review",
        reason: null,
        attempts: 0,
        draft: false,
        status: null,
        url: null,
        updatedAt: NOW,
      }),
    });
  });

  test("returns the other reviews when one review has a record that is not valid", () => {
    addReview("1");
    addReview("2");
    store.settle(
      target("1"),
      { state: "waiting_pending_review", reason: null },
      NOW,
    );
    db.run(
      sql`UPDATE pull_request_review_posts SET reason = 'odd' WHERE review_id = 'review-1'`,
    );

    expect(postable()).toEqual(["review-2"]);
  });

  test("reports the review whose record has a reason that is not known", () => {
    addReview();
    store.settle(
      target(),
      { state: "waiting_pending_review", reason: null },
      NOW,
    );
    db.run(sql`UPDATE pull_request_review_posts SET reason = 'odd'`);
    const invalid: string[] = [];

    store.listPostable((id) => invalid.push(id));

    expect(invalid).toEqual(["review-1"]);
  });

  test("reports the review whose record has a status that is not known", () => {
    addReview();
    store.settle(
      target(),
      { state: "waiting_pending_review", reason: null },
      NOW,
    );
    db.run(sql`UPDATE pull_request_review_posts SET status_state = 'odd'`);
    const invalid: string[] = [];

    store.listPostable((id) => invalid.push(id));

    expect(invalid).toEqual(["review-1"]);
  });

  test("leaves out a review whose mode is not known", () => {
    addReview();
    db.run(sql`UPDATE pull_request_reviews SET mode = 'odd'`);

    expect(postable()).toEqual([]);
  });

  test("returns what the agent read", () => {
    addReview();
    const reviews = createSqlitePullRequestReviewStore(db);
    reviews.beginReads("run-1");
    reviews.endReads("run-1", {
      reads: 4,
      matched: 4,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });

    expect(store.listPostable(() => {})[0]?.reads).toEqual({
      started: 1,
      audited: 1,
      reads: 4,
      matched: 4,
      outside: 1,
      unconfirmed: 0,
      unknown: 0,
    });
  });
});

describe("begin", () => {
  test("writes the first record as posting with one attempt", () => {
    addReview();

    const result = store.begin(target(), NOW);

    expect([result, postRow()?.slice(0, 3)]).toEqual([
      { kind: "ok", attempts: 1 },
      ["posting", null, 1],
    ]);
  });

  test("takes the right to post a waiting record and counts the attempt", () => {
    addReview();
    store.settle(
      target(),
      { state: "waiting_pending_review", reason: null },
      NOW,
    );

    expect(store.begin(target(), LATER)).toEqual({
      kind: "ok",
      attempts: 1,
    });
  });

  test("does not give the right twice", () => {
    addReview();
    store.begin(target(), NOW);

    expect(store.begin(target(), LATER)).toEqual({ kind: "taken" });
  });

  test("gives the right again to a refusal after the delay, with one more attempt", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "rejected", NOW);

    expect(store.begin(target(), LATER)).toEqual({
      kind: "ok",
      attempts: 2,
    });
  });

  test("does not give the right to a refusal before the delay", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "rejected", NOW);

    expect(store.begin(target(), NOW)).toEqual({ kind: "taken" });
  });

  test("does not give the right to a record whose outcome is not known", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "unknown_outcome", NOW);

    expect(store.begin(target(), LATER)).toEqual({ kind: "taken" });
  });

  test("gives the right again to a record whose outcome is not known after it is confirmed absent", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "unknown_outcome", NOW);
    store.confirmAbsent("post-1", NOW);

    expect(store.begin(target(), LATER)).toEqual({ kind: "ok", attempts: 2 });
  });

  test("writes nothing for an item that is deleted", () => {
    addReview();
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect([store.begin(target(), NOW), postRow()]).toEqual([
      { kind: "item_deleted" },
      undefined,
    ]);
  });

  test("writes nothing for a review that does not exist", () => {
    expect(store.begin(target("9"), NOW)).toEqual({
      kind: "item_deleted",
    });
  });

  test("writes nothing when the repository is no longer registered", () => {
    addReview();
    db.run(sql`DELETE FROM repositories`);

    expect([store.begin(target(), NOW), postRow()]).toEqual([
      { kind: "repository_unregistered" },
      undefined,
    ]);
  });

  test("writes nothing when the product of the repository is deleted", () => {
    addReview();
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("p1", NOW);

    expect(store.begin(target(), NOW)).toEqual({
      kind: "repository_unregistered",
    });
  });
});

describe("settle", () => {
  test("writes a held record without an attempt", () => {
    addReview();

    const written = store.settle(
      target(),
      { state: "held", reason: "local_path" },
      NOW,
    );

    expect([written, postRow()?.slice(0, 3)]).toEqual([
      true,
      ["held", "local_path", 0],
    ]);
  });

  test("writes a record that waits again over a waiting record", () => {
    addReview();
    store.settle(
      target(),
      { state: "waiting_pending_review", reason: null },
      NOW,
    );

    expect(
      store.settle(
        target(),
        { state: "skipped", reason: "window_expired" },
        NOW,
      ),
    ).toBe(true);
  });

  test("writes over a refusal", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "rejected", NOW);

    store.settle(target(), { state: "held", reason: "leak_found" }, LATER);

    expect(postRow()?.slice(0, 2)).toEqual(["held", "leak_found"]);
  });

  test.each(["unknown_outcome"] as const)(
    "does not write over a record whose outcome is not known",
    () => {
      addReview();
      store.begin(target(), NOW);
      store.fail("post-1", "unknown_outcome", NOW);

      expect(
        store.settle(target(), { state: "held", reason: "local_path" }, LATER),
      ).toBe(false);
    },
  );

  test("does not write over a record that was posted", () => {
    addReview();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 1, nodeId: "PRR_1", url: null },
      NOW,
    );

    expect(
      store.settle(target(), { state: "held", reason: "local_path" }, LATER),
    ).toBe(false);
  });
});

describe("confirmAbsent", () => {
  test("turns a record whose outcome is not known into a refusal that keeps the attempt", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "unknown_outcome", NOW);

    store.confirmAbsent("post-1", LATER);

    expect(postRow()?.slice(0, 3)).toEqual(["failed", "rejected", 1]);
  });

  test("throws for a record whose outcome is known", () => {
    addReview();
    store.begin(target(), NOW);

    expect(() => store.confirmAbsent("post-1", LATER)).toThrow(
      "No review post to write the result of: post-1",
    );
  });
});

describe("release", () => {
  test("puts a post in progress back to waiting and takes back the attempt", () => {
    addReview();
    store.begin(target(), NOW);

    store.release("post-1", LATER);

    expect(postRow()?.slice(0, 3)).toEqual(["waiting_pending_review", null, 0]);
  });

  test("throws for a post that is not in progress", () => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);

    expect(() => store.release("post-1", LATER)).toThrow(
      "No review post in progress: post-1",
    );
  });
});

describe("complete", () => {
  test("writes a sent review with the ids and the url", () => {
    addReview();
    store.begin(target(), NOW);

    store.complete(
      "post-1",
      {
        draft: false,
        reason: "body_only",
        reviewId: 77,
        nodeId: "PRR_77",
        url: "https://github.com/acme/blog/pull/1#pullrequestreview-77",
      },
      LATER,
    );

    expect(postRow()).toEqual([
      "posted",
      "body_only",
      1,
      0,
      77,
      "PRR_77",
      "https://github.com/acme/blog/pull/1#pullrequestreview-77",
      null,
      0,
    ]);
  });

  test("writes a draft review as posted_draft", () => {
    addReview();
    store.begin(target(), NOW);

    store.complete(
      "post-1",
      { draft: true, reason: null, reviewId: 77, nodeId: "PRR_77", url: null },
      LATER,
    );

    expect(postRow()?.slice(0, 4)).toEqual(["posted_draft", null, 1, 1]);
  });

  test("writes the review that was found for a record whose outcome was not known", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "unknown_outcome", NOW);

    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 77, nodeId: "PRR_77", url: null },
      LATER,
    );

    expect(postRow()?.[0]).toBe("posted");
  });

  test("throws for a record that is not being posted", () => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);

    expect(() =>
      store.complete(
        "post-1",
        { draft: false, reason: null, reviewId: 1, nodeId: "PRR_1", url: null },
        LATER,
      ),
    ).toThrow("No review post to write the result of: post-1");
  });
});

describe("fail", () => {
  test("writes a refusal and keeps the attempt", () => {
    addReview();
    store.begin(target(), NOW);

    store.fail("post-1", "rejected", LATER);

    expect(postRow()?.slice(0, 3)).toEqual(["failed", "rejected", 1]);
  });

  test("writes a refusal and takes back the attempt when it is asked not to count it", () => {
    addReview();
    store.begin(target(), NOW);

    store.fail("post-1", "rejected", LATER, { uncounted: true });

    expect(postRow()?.slice(0, 3)).toEqual(["failed", "rejected", 0]);
  });

  test("keeps the attempt when it is asked to count it", () => {
    addReview();
    store.begin(target(), NOW);

    store.fail("post-1", "rejected", LATER, { uncounted: false });

    expect(postRow()?.slice(0, 3)).toEqual(["failed", "rejected", 1]);
  });

  test("writes a rate limit and takes back the attempt", () => {
    addReview();
    store.begin(target(), NOW);

    store.fail("post-1", "rate_limited", LATER);

    expect(postRow()?.slice(0, 3)).toEqual(["failed", "rate_limited", 0]);
  });

  test("writes an outcome that is not known as unknown", () => {
    addReview();
    store.begin(target(), NOW);

    store.fail("post-1", "unknown_outcome", LATER);

    expect(postRow()?.slice(0, 3)).toEqual(["unknown", "unknown_outcome", 1]);
  });

  test("throws for a post that is not in progress", () => {
    addReview();

    expect(() => store.fail("post-1", "rejected", NOW)).toThrow(
      "No review post in progress: post-1",
    );
  });
});

describe("recordStatus", () => {
  test("writes the result of the status", () => {
    addReview();
    store.begin(target(), NOW);

    store.recordStatus("post-1", "failed");

    expect(postRow()?.[7]).toBe("failed");
  });
});

describe("recordComments, listUnreadComments and factoryNodeIds", () => {
  function posted(suffix = "1") {
    store.begin(target(suffix), NOW);
    store.complete(
      `post-${suffix}`,
      {
        draft: false,
        reason: null,
        reviewId: Number(suffix) * 10,
        nodeId: `PRR_${suffix}`,
        url: null,
      },
      NOW,
    );
  }

  test("lists a posted review whose comments were not read back", () => {
    addReview();
    posted();

    expect(store.listUnreadComments()).toEqual([
      {
        postId: "post-1",
        repository: "acme/blog",
        number: 1,
        githubReviewId: 10,
        requested: false,
      },
    ]);
  });

  test("stops listing a review whose comments were recorded", () => {
    addReview();
    posted();

    store.recordComments("post-1", [commentAt("PRRC_1"), commentAt("PRRC_2")]);

    expect(store.listUnreadComments()).toEqual([]);
  });

  test("does not list a record that is not posted", () => {
    addReview();
    store.begin(target(), NOW);

    expect(store.listUnreadComments()).toEqual([]);
  });

  test("returns the ids of the review and its comments for the pull request", () => {
    addReview();
    posted();
    store.recordComments("post-1", [commentAt("PRRC_1"), commentAt("PRRC_2")]);

    expect(store.factoryNodeIds("PR_1")).toEqual(
      new Set(["PRR_1", "PRRC_1", "PRRC_2"]),
    );
  });

  test("returns nothing for another pull request", () => {
    addReview("1");
    addReview("2");
    posted("1");
    store.recordComments("post-1", [commentAt("PRRC_1")]);

    expect(store.factoryNodeIds("PR_2")).toEqual(new Set());
  });

  test("ties each comment to its finding when it matches the inline plan of the begin", () => {
    addReview();
    store.begin(target(), NOW, [
      { index: 0, path: "src/a.ts", line: 3 },
      { index: 2, path: "src/b.ts", line: 8 },
    ]);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 10, nodeId: "PRR_1", url: null },
      NOW,
    );

    store.recordComments("post-1", [
      commentAt("PRRC_1", 0, "src/a.ts"),
      commentAt("PRRC_2", 2, "src/b.ts"),
    ]);

    expect(
      db.values(
        sql`SELECT github_node_id, finding_index FROM pull_request_review_comments ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["PRRC_1", 0],
      ["PRRC_2", 2],
    ]);
  });

  test("ties no comment to a finding when the begin kept no inline plan", () => {
    addReview();
    posted();

    store.recordComments("post-1", [commentAt("PRRC_1")]);

    expect(
      db.values(sql`SELECT finding_index FROM pull_request_review_comments`),
    ).toEqual([[null]]);
  });

  test("ties no comment to a finding when a comment is not on the planned path", () => {
    addReview();
    store.begin(target(), NOW, [{ index: 0, path: "src/a.ts", line: 3 }]);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 10, nodeId: "PRR_1", url: null },
      NOW,
    );

    store.recordComments("post-1", [commentAt("PRRC_1", 0, "src/other.ts")]);

    expect(
      db.values(sql`SELECT finding_index FROM pull_request_review_comments`),
    ).toEqual([[null]]);
  });

  describe("a review that has no line comment although the plan has findings", () => {
    const PLAN = [{ index: 0, path: "src/a.ts", line: 3 }];

    function postedWithPlan() {
      addReview();
      store.begin(target(), NOW, PLAN);
      store.complete(
        "post-1",
        {
          draft: false,
          reason: null,
          reviewId: 10,
          nodeId: "PRR_1",
          url: null,
        },
        NOW,
      );
    }

    function plan(): unknown {
      return db.values(
        sql`SELECT inline_findings FROM pull_request_review_posts`,
      )[0]?.[0];
    }

    test("is a review written in the body when its result was not seen: the plan becomes empty", () => {
      postedWithPlan();

      store.recordComments("post-1", [], true);

      expect(plan()).toBe("[]");
    });

    test("keeps the plan when the result was seen, so that a late read-back does not take the threads away", () => {
      postedWithPlan();

      store.recordComments("post-1", []);

      expect(plan()).toBe(JSON.stringify(PLAN));
    });

    test("keeps the plan when the review could not be read", () => {
      postedWithPlan();

      store.recordComments("post-1", null, true);

      expect(plan()).toBe(JSON.stringify(PLAN));
    });

    test("still records that the comments were read when the review could not be read", () => {
      postedWithPlan();

      store.recordComments("post-1", null);

      expect(store.listUnreadComments()).toEqual([]);
    });

    test("keeps the plan when a comment was read back", () => {
      postedWithPlan();

      store.recordComments("post-1", [commentAt("PRRC_1")], true);

      expect(plan()).toBe(JSON.stringify(PLAN));
    });

    test("keeps the plan after the comments were read once, so that a thread reply that may exist stays valid", () => {
      postedWithPlan();
      store.recordComments("post-1", [commentAt("PRRC_1")]);

      store.recordComments("post-1", [], true);

      expect(plan()).toBe(JSON.stringify(PLAN));
    });
  });

  test("ties two comments on the same line to their own findings", () => {
    addReview();
    store.begin(target(), NOW, [
      { index: 0, path: "src/a.ts", line: 9 },
      { index: 1, path: "src/a.ts", line: 9 },
    ]);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 10, nodeId: "PRR_1", url: null },
      NOW,
    );

    store.recordComments("post-1", [
      commentAt("PRRC_2", 1),
      commentAt("PRRC_1", 0),
    ]);

    expect(
      db.values(
        sql`SELECT github_node_id, finding_index FROM pull_request_review_comments ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["PRRC_1", 0],
      ["PRRC_2", 1],
    ]);
  });

  test("keeps the inline plan of the last begin when the post is tried again", () => {
    addReview();
    store.begin(target(), NOW, [{ index: 0, path: "src/a.ts", line: 3 }]);
    store.fail("post-1", "rejected", NOW);
    store.begin(target(), LATER, [{ index: 1, path: "src/b.ts", line: 8 }]);

    expect(
      db.values(
        sql`SELECT inline_findings FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([['[{"index":1,"path":"src/b.ts","line":8}]']]);
  });

  test("keeps an empty inline plan apart from no plan", () => {
    addReview();
    store.begin(target(), NOW, []);

    expect(
      db.values(
        sql`SELECT inline_findings FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([["[]"]]);
  });

  test("writes whether the head had moved when the begin takes it", () => {
    addReview();
    store.begin(target(), NOW, [], true);

    expect(
      db.values(
        sql`SELECT head_moved FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([[1]]);
  });

  test("writes no answer about the head when the begin takes none", () => {
    addReview();
    store.begin(target(), NOW);

    expect(
      db.values(
        sql`SELECT head_moved FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([[null]]);
  });

  test("writes the answer about the head of the last begin when the post is tried again", () => {
    addReview();
    store.begin(target(), NOW, [], true);
    store.fail("post-1", "rejected", NOW);
    store.begin(target(), LATER, [], false);

    expect(
      db.values(
        sql`SELECT head_moved FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([[0]]);
  });

  test("reads the answer about the head back as a boolean", () => {
    addReview();
    store.begin(target(), NOW, [], false);

    expect(store.listByWorkItem("item-1").get("run-1")?.post?.headMoved).toBe(
      false,
    );
  });

  test("reads no answer about the head as null", () => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);

    expect(store.listByWorkItem("item-1").get("run-1")?.post?.headMoved).toBe(
      null,
    );
  });

  test("writes nothing for a post that does not exist when there are no comments", () => {
    expect(() => store.recordComments("missing", [])).not.toThrow();
  });

  test("treats an inline plan that cannot be read as no plan", () => {
    addReview();
    posted();
    db.run(
      sql`UPDATE pull_request_review_posts SET inline_findings = 'not json' WHERE id = 'post-1'`,
    );

    store.recordComments("post-1", [commentAt("PRRC_1")]);

    expect(
      db.values(sql`SELECT finding_index FROM pull_request_review_comments`),
    ).toEqual([[null]]);
  });

  test("treats an inline plan of a wrong shape as no plan", () => {
    addReview();
    posted();
    db.run(
      sql`UPDATE pull_request_review_posts SET inline_findings = '[{"index":"x"}]' WHERE id = 'post-1'`,
    );

    store.recordComments("post-1", [commentAt("PRRC_1")]);

    expect(
      db.values(sql`SELECT finding_index FROM pull_request_review_comments`),
    ).toEqual([[null]]);
  });

  test("writes the same comment once", () => {
    addReview();
    posted();

    store.recordComments("post-1", [commentAt("PRRC_1")]);
    store.recordComments("post-1", [commentAt("PRRC_1")]);

    expect(
      db.values(sql`SELECT count(*) FROM pull_request_review_comments`),
    ).toEqual([[1]]);
  });

  test("returns only the ids that are written when a posted review has no id of its own", () => {
    addReview();
    store.begin(target(), NOW);

    expect(store.factoryNodeIds("PR_1")).toEqual(new Set());
  });
});

describe("abandonStale", () => {
  test("turns a post that has been in progress for long into one whose outcome is not known", () => {
    addReview();
    store.begin(target(), NOW);

    const count = store.abandonStale(LATER.getTime(), LATER);

    expect([count, postRow()?.slice(0, 2)]).toEqual([
      1,
      ["unknown", "unknown_outcome"],
    ]);
  });

  test("leaves a post that started recently", () => {
    addReview();
    store.begin(target(), LATER);

    expect(store.abandonStale(NOW.getTime(), LATER)).toBe(0);
  });
});

describe("the files whose diff was not read", () => {
  // 準備が書いた範囲と、道具が差分を返したファイル。b.ts だけを返していない。
  function recordReads(): void {
    db.run(
      sql`UPDATE pull_request_reviews SET changes = ${JSON.stringify({ base: "f".repeat(40), files: ["a.ts", "b.ts"] })}, diff_read_files = ${JSON.stringify(["a.ts"])}`,
    );
  }

  test("are given to the post", () => {
    addReview();
    recordReads();

    expect(
      store.listPostable(() => {}).map((review) => review.unreadFiles),
    ).toEqual([["b.ts"]]);
  });

  test("are given to the screen", () => {
    addReview();
    recordReads();

    expect(store.listByWorkItem("item-1").get("run-1")?.unreadFiles).toEqual([
      "b.ts",
    ]);
  });
});

describe("listByWorkItem", () => {
  test("returns the record of posting and the reads of the run of the review", () => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);

    expect(store.listByWorkItem("item-1")).toEqual(
      new Map([
        [
          "run-1",
          {
            post: {
              state: "held",
              reason: "local_path",
              attempts: 0,
              url: null,
              draft: false,
              headMoved: null,
              status: null,
              updatedAt: NOW,
            },
            mode: "read_only",
            trigger: "label",
            followsHeadSha: null,
            replyStreak: 0,
            lineComments: null,
            requested: false,
            requestedEntry: null,
            unreadFiles: null,
            reads: {
              started: 0,
              audited: 0,
              reads: 0,
              matched: 0,
              outside: 0,
              unconfirmed: 0,
              unknown: 0,
            },
          },
        ],
      ]),
    );
  });

  test("returns a held record that has no reason, as the screen shows a held record of an older version", () => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);
    db.run(sql`UPDATE pull_request_review_posts SET reason = NULL`);

    expect(
      [...store.listByWorkItem("item-1").values()].map((view) => [
        view.post?.state,
        view.post?.reason,
      ]),
    ).toEqual([["held", null]]);
  });

  test("returns a review that has no record of posting with a null record", () => {
    addReview();

    expect(store.listByWorkItem("item-1").get("run-1")?.post).toBeNull();
  });

  test("returns the reviews of every run of the item", () => {
    addReview();
    const runs = createSqliteRunRepository(db);
    runs.add({
      id: "run-2",
      workItemId: "item-1",
      attempt: 2,
      repository: "acme/blog",
      branch: "chore/afk-1",
      startedAt: NOW,
      extensionRepository: null,
      extensionSha: null,
    });
    createSqlitePullRequestReviewStore(db).record({
      id: "review-2",
      pullRequestId: "PR_1",
      runId: "run-2",
      headSha: HEAD,
      viewerLogin: "me",
      configSha: "b".repeat(40),
      mode: "executing",
      allowedMode: "executing",
      trigger: "label",
      draftPolicy: "others",
      createdAt: NOW,
    });

    expect(
      [...store.listByWorkItem("item-1")].map(([runId, view]) => [
        runId,
        view.mode,
      ]),
    ).toEqual([
      ["run-1", "read_only"],
      ["run-2", "executing"],
    ]);
  });

  test("throws for a record whose state is not known", () => {
    addReview();
    store.settle(target(), { state: "held", reason: "local_path" }, NOW);
    db.run(sql`UPDATE pull_request_review_posts SET state = 'odd'`);

    expect(() => store.listByWorkItem("item-1")).toThrow(
      "Invalid pull request review post row post-1: state invalid_value",
    );
  });

  test("leaves out a review whose mode is not known", () => {
    addReview();
    db.run(sql`UPDATE pull_request_reviews SET mode = 'odd'`);

    expect(store.listByWorkItem("item-1").size).toBe(0);
  });

  test("returns nothing for an item that has no review", () => {
    expect(store.listByWorkItem("item-9").size).toBe(0);
  });
});

describe("purging a work item", () => {
  test("purges the records of posting of the purged items and keeps the others", () => {
    addReview("1");
    addReview("2");
    for (const suffix of ["1", "2"]) {
      store.begin(target(suffix), NOW);
      store.complete(
        `post-${suffix}`,
        {
          draft: false,
          reason: null,
          reviewId: 1,
          nodeId: `PRR_${suffix}`,
          url: null,
        },
        NOW,
      );
      store.recordComments(`post-${suffix}`, [commentAt(`PRRC_${suffix}`)]);
    }
    const items = createSqliteWorkItemRepository(db);
    items.markDeleted("item-1", FINISHED);

    items.purgeDeletedBefore(NOW.getTime(), NOW.getTime());

    expect([
      db.values(sql`SELECT id FROM pull_request_review_posts`),
      db.values(sql`SELECT github_node_id FROM pull_request_review_comments`),
    ]).toEqual([[["post-2"]], [["PRRC_2"]]]);
  });
});

// 書いた(送った)投稿を、タスクごとに作る。
function posted(suffix: string, options: { statusDue?: boolean } = {}) {
  addReview(suffix);
  store.begin(target(suffix), NOW);
  store.complete(
    `post-${suffix}`,
    {
      draft: false,
      reason: null,
      reviewId: Number(suffix) + 70,
      nodeId: `PRR_${suffix}`,
      url: null,
      statusDue: options.statusDue ?? false,
    },
    NOW,
  );
}

function sameCommit(suffix: string) {
  db.run(
    sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = ${`review-${suffix}`}`,
  );
}

function supersede(suffix: string, reviewId: number) {
  addReview(suffix);
  sameCommit(suffix);
  store.begin(target(suffix), NOW);
  store.complete(
    `post-${suffix}`,
    {
      draft: false,
      reason: null,
      reviewId,
      nodeId: `PRR_${suffix}`,
      url: null,
      supersedesStatus: true,
    },
    LATER,
  );
}

describe("the status that is due", () => {
  test("is listed for a post that was written with a status due", () => {
    posted("1", { statusDue: true });

    expect(store.listStatusDue()).toEqual([
      {
        postId: "post-1",
        repository: "acme/blog",
        sha: HEAD,
        kind: "success",
        sinceMs: NOW.getTime(),
        requested: false,
      },
    ]);
  });

  test("is not listed for a post without it", () => {
    posted("1");

    expect(store.listStatusDue()).toEqual([]);
  });

  test("is shown as no status until it is set", () => {
    posted("1", { statusDue: true });

    expect(
      store.listByWorkItem("item-1").get("run-1")?.post?.status,
    ).toBeNull();
  });

  test("is cleared by recording the status", () => {
    posted("1", { statusDue: true });

    store.recordStatus("post-1", "success");

    expect(store.listStatusDue()).toEqual([]);
  });

  test("lists the earlier success as pending after a later post of the same commit that supersedes it", () => {
    posted("1", { statusDue: true });
    store.recordStatus("post-1", "success");

    supersede("2", 72);

    expect(store.listStatusDue()).toEqual([
      {
        postId: "post-1",
        repository: "acme/blog",
        sha: HEAD,
        kind: "pending",
        sinceMs: LATER.getTime(),
        requested: false,
      },
    ]);
  });

  test("cancels the success that is not set yet when a later post of the same commit supersedes it", () => {
    posted("1", { statusDue: true });

    supersede("2", 72);

    expect(store.listStatusDue()).toEqual([]);
  });

  test("shows no status for the success that was cancelled", () => {
    posted("1", { statusDue: true });

    supersede("2", 72);

    expect(
      store.listByWorkItem("item-1").get("run-1")?.post?.status,
    ).toBeNull();
  });

  test("keeps the success that is due when a later post that does not supersede is written", () => {
    posted("1", { statusDue: true });

    posted("2");

    expect(store.listStatusDue().map((due) => due.postId)).toEqual(["post-1"]);
  });

  test("clears the due status with null", () => {
    posted("1", { statusDue: true });

    store.recordStatus("post-1", null);

    expect(store.listStatusDue()).toEqual([]);
  });

  test("reads a status whose overwrite was refused", () => {
    posted("1");
    store.recordStatus("post-1", "pending_failed");

    expect(store.listByWorkItem("item-1").get("run-1")?.post?.status).toBe(
      "pending_failed",
    );
  });

  test("still shows the earlier success while the overwrite is due", () => {
    posted("1", { statusDue: true });
    store.recordStatus("post-1", "success");

    supersede("2", 72);

    expect(store.listByWorkItem("item-1").get("run-1")?.post?.status).toBe(
      "success",
    );
  });

  test("does not touch a success on another commit", () => {
    posted("1", { statusDue: true });
    store.recordStatus("post-1", "success");
    addReview("2");
    sameCommit("2");
    db.run(
      sql`UPDATE pull_request_reviews SET head_sha = ${"b".repeat(40)} WHERE id = 'review-2'`,
    );
    store.begin(target("2"), NOW);

    store.complete(
      "post-2",
      {
        draft: false,
        reason: null,
        reviewId: 72,
        nodeId: "PRR_2",
        url: null,
        supersedesStatus: true,
      },
      LATER,
    );

    expect(store.listStatusDue()).toEqual([]);
  });

  test("reads a pending status", () => {
    posted("1");
    store.recordStatus("post-1", "pending");

    expect(store.listByWorkItem("item-1").get("run-1")?.post?.status).toBe(
      "pending",
    );
  });
});

describe("hasNewerFindings", () => {
  const WITH_FINDINGS: ReviewReport = {
    ...REPORT,
    findings: [
      {
        path: "src/cache.ts",
        line: 12,
        label: "imo",
        depth: null,
        aspect: null,
        title: "Reads twice",
        body: "The second read can be stale.",
        checked: [],
      },
    ],
  };
  const EARLIER = new Date(FINISHED.getTime() - 1000);
  const LATER_REVIEW = new Date(FINISHED.getTime() + 1000);

  // 同じ PR(PR_1)と同じコミットの、2つ目のレビューを足す。投稿の記録は足さない。
  function second(options: Parameters<typeof addReview>[1] = {}) {
    addReview("2", options);
    sameCommit("2");
  }

  test("is true when a later review of the same commit has findings", () => {
    posted("1", { statusDue: true });
    second({ report: WITH_FINDINGS, createdAt: LATER_REVIEW });

    expect(store.hasNewerFindings("post-1")).toBe(true);
  });

  test.each([
    ["is unstructured", { unstructured: true }],
    ["was truncated", { truncated: true }],
  ])("is true when a later review %s", (_case, overrides) => {
    posted("1", { statusDue: true });
    second({ report: { ...REPORT, ...overrides }, createdAt: LATER_REVIEW });

    expect(store.hasNewerFindings("post-1")).toBe(true);
  });

  test.each([
    ["has only what was not checked", { unverified: ["Not run"] }],
    ["stopped", { outcome: "stopped" as const, stopReason: "Not safe" }],
  ])("is false when a later review %s", (_case, overrides) => {
    posted("1", { statusDue: true });
    second({ report: { ...REPORT, ...overrides }, createdAt: LATER_REVIEW });

    expect(store.hasNewerFindings("post-1")).toBe(false);
  });

  test("is false when the later review has no finding", () => {
    posted("1", { statusDue: true });
    second({ createdAt: LATER_REVIEW });

    expect(store.hasNewerFindings("post-1")).toBe(false);
  });

  test("is false when the review with findings is earlier", () => {
    posted("1", { statusDue: true });
    second({ report: WITH_FINDINGS, createdAt: EARLIER });

    expect(store.hasNewerFindings("post-1")).toBe(false);
  });

  test("tells a review of the same time by its id", () => {
    posted("1", { statusDue: true });
    second({ report: WITH_FINDINGS });

    expect(store.hasNewerFindings("post-1")).toBe(true);
  });

  test("is false for a review of the same time with a smaller id", () => {
    posted("2", { statusDue: true });
    addReview("1", { report: WITH_FINDINGS });
    sameCommit("2");
    sameCommit("1");

    expect(store.hasNewerFindings("post-2")).toBe(false);
  });

  test("is false for a review of another commit", () => {
    posted("1", { statusDue: true });
    second({ report: WITH_FINDINGS, createdAt: LATER_REVIEW });
    db.run(
      sql`UPDATE pull_request_reviews SET head_sha = ${"b".repeat(40)} WHERE id = 'review-2'`,
    );

    expect(store.hasNewerFindings("post-1")).toBe(false);
  });

  test("is false for a review of another pull request", () => {
    posted("1", { statusDue: true });
    addReview("2", { report: WITH_FINDINGS, createdAt: LATER_REVIEW });

    expect(store.hasNewerFindings("post-1")).toBe(false);
  });

  test("is false for a later review whose run failed", () => {
    posted("1", { statusDue: true });
    second({ report: WITH_FINDINGS, createdAt: LATER_REVIEW, run: "failed" });

    expect(store.hasNewerFindings("post-1")).toBe(false);
  });

  test("is true for a later review whose report cannot be read", () => {
    posted("1", { statusDue: true });
    second({ createdAt: LATER_REVIEW });
    db.run(sql`UPDATE runs SET review_report = 'not json' WHERE id = 'run-2'`);

    expect(store.hasNewerFindings("post-1")).toBe(true);
  });

  test("is false for a post that does not exist", () => {
    expect(store.hasNewerFindings("post-9")).toBe(false);
  });
});

describe("the drafts that are watched", () => {
  function drafted(suffix = "1") {
    addReview(suffix);
    store.begin(target(suffix), NOW);
    store.complete(
      `post-${suffix}`,
      {
        draft: true,
        reason: null,
        reviewId: 77,
        nodeId: `PRR_${suffix}`,
        url: null,
      },
      NOW,
    );
  }

  test("lists a draft that was written after the time", () => {
    drafted();

    expect(store.listDrafts(NOW.getTime() - 1000)).toEqual([
      {
        postId: "post-1",
        workItemId: "item-1",
        pullRequestId: "PR_1",
        repository: "acme/blog",
        number: 1,
        githubNodeId: "PRR_1",
        requested: false,
      },
    ]);
  });

  test("leaves out a draft that was written before the time", () => {
    drafted();

    expect(store.listDrafts(LATER.getTime())).toEqual([]);
  });

  test("leaves out a review that was sent", () => {
    posted("1");

    expect(store.listDrafts(0)).toEqual([]);
  });

  test("marks a draft that the user sent as posted", () => {
    drafted();

    store.markDraftSubmitted("post-1", LATER);

    expect([postRow()?.[0], postRow()?.[3]]).toEqual(["posted", 0]);
  });

  test("marks a draft that the user threw away as discarded", () => {
    drafted();

    store.markDraftDiscarded("post-1", LATER);

    expect(postRow()?.[0]).toBe("discarded");
  });

  test("throws for a post that is not a draft", () => {
    posted("1");

    expect(() => store.markDraftSubmitted("post-1", LATER)).toThrow(
      "No review post to write the result of: post-1",
    );
  });
});

describe("a post that a human asked for", () => {
  function ask(suffix = "1") {
    return store.requestPost(`review-${suffix}`, LATER, "screen");
  }

  function requestedAt(suffix = "1") {
    return db.values(
      sql`SELECT post_requested_at FROM pull_request_reviews WHERE id = ${`review-${suffix}`}`,
    )[0]?.[0];
  }

  test("writes the time of the request for a review that has no record", () => {
    addReview();

    expect([ask(), requestedAt()]).toEqual(["requested", LATER.getTime()]);
  });

  test("reads back which entry asked", () => {
    addReview();

    store.requestPost("review-1", LATER, "mcp");

    expect(
      [...store.listByWorkItem("item-1").values()].map(
        (view) => view.requestedEntry,
      ),
    ).toEqual(["mcp"]);
  });

  test("keeps the entry of the first request", () => {
    addReview();
    ask();

    store.requestPost("review-1", new Date(0), "mcp");

    expect(
      [...store.listByWorkItem("item-1").values()].map(
        (view) => view.requestedEntry,
      ),
    ).toEqual(["screen"]);
  });

  test("does not write the request again", () => {
    addReview();
    ask();

    expect([
      store.requestPost("review-1", new Date(0), "mcp"),
      requestedAt(),
    ]).toEqual(["already", LATER.getTime()]);
  });

  test.each(["before_enabled", "window_expired", "waiting_expired"] as const)(
    "drops the record of a review that was skipped for %s, so that the round writes it again",
    (reason) => {
      addReview();
      store.settle(target(), { state: "skipped", reason }, NOW);

      expect([ask(), postRow(), requestedAt()]).toEqual([
        "requested",
        undefined,
        LATER.getTime(),
      ]);
    },
  );

  test("asks again for a review that was skipped again", () => {
    addReview();
    store.settle(target(), { state: "skipped", reason: "window_expired" }, NOW);
    ask();
    store.settle(
      { reviewId: "review-1", postId: "post-2" },
      { state: "skipped", reason: "waiting_expired" },
      LATER,
    );

    expect(
      store.requestPost("review-1", new Date(LATER.getTime() + 1), "screen"),
    ).toBe("requested");
  });

  test("refuses a review that was skipped for a reason that a request does not cure", () => {
    addReview();
    store.settle(
      target(),
      { state: "skipped", reason: "pull_request_closed" },
      NOW,
    );

    expect([ask(), postRow()?.[1], requestedAt()]).toEqual([
      "not_requestable",
      "pull_request_closed",
      null,
    ]);
  });

  test("refuses a review that was posted", () => {
    addReview();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 7, nodeId: "PRR_1", url: null },
      NOW,
    );

    expect(ask()).toBe("not_requestable");
  });

  test("lists the review that is open for a request, with the time of the request", () => {
    addReview();
    ask();

    expect(store.findRequestable("item-1")?.requestedAt).toEqual(LATER);
  });

  test("lists a review that was skipped", () => {
    addReview();
    store.settle(target(), { state: "skipped", reason: "before_enabled" }, NOW);

    expect(store.findRequestable("item-1")?.post?.reason).toBe(
      "before_enabled",
    );
  });

  test("does not list a review that was posted", () => {
    addReview();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 7, nodeId: "PRR_1", url: null },
      NOW,
    );

    expect(store.findRequestable("item-1")).toBeUndefined();
  });

  test("does not list a review whose record has a reason that is not known", () => {
    addReview();
    db.run(
      sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at) VALUES ('post-1', 'review-1', 'skipped', 'bogus', 0, 0, 0, ${NOW.getTime()})`,
    );

    expect(store.findRequestable("item-1")).toBeUndefined();
  });

  test("does not list the review of another item", () => {
    addReview("2");

    expect(store.findRequestable("item-1")).toBeUndefined();
  });

  test("does not list the review of an item that was completed", () => {
    addReview();
    db.run(sql`UPDATE work_items SET status = 'done'`);

    expect(store.findRequestable("item-1")).toBeUndefined();
  });

  test("keeps a review that was asked for in the list of the round", () => {
    addReview();
    ask();

    expect(
      store.listPostable(() => {}).map((review) => review.requestedAt),
    ).toEqual([LATER]);
  });

  test("does not list a review that was asked for once the item is completed", () => {
    addReview();
    ask();
    db.run(sql`UPDATE work_items SET status = 'done'`);

    expect(postable()).toEqual([]);
  });

  test("still lists a review that nobody asked for once the item is completed", () => {
    addReview();
    db.run(sql`UPDATE work_items SET status = 'done'`);

    expect(postable()).toEqual(["review-1"]);
  });

  test("shows the request in the view of the item", () => {
    addReview();
    ask();

    expect(store.listByWorkItem("item-1").get("run-1")?.requested).toBe(true);
  });

  test("marks the status that is due for a post that was asked for", () => {
    addReview();
    ask();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      {
        draft: false,
        reason: null,
        reviewId: 7,
        nodeId: "PRR_1",
        url: null,
        statusDue: true,
      },
      NOW,
    );

    expect(store.listStatusDue().map((due) => due.requested)).toEqual([true]);
  });

  test("marks the draft that was written for a post that was asked for", () => {
    addReview();
    ask();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: true, reason: null, reviewId: 7, nodeId: "PRR_1", url: null },
      NOW,
    );

    expect(store.listDrafts(0).map((draft) => draft.requested)).toEqual([true]);
  });

  test("marks the comments that were not read back for a post that was asked for", () => {
    addReview();
    ask();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 7, nodeId: "PRR_1", url: null },
      NOW,
    );

    expect(
      store.listUnreadComments().map((unread) => unread.requested),
    ).toEqual([true]);
  });
});

describe("expireUnknown", () => {
  test("keeps the state and changes the reason", () => {
    addReview();
    store.begin(target(), NOW);
    store.fail("post-1", "unknown_outcome", NOW);

    store.expireUnknown("post-1", LATER);

    expect([postRow()?.[0], postRow()?.[1]]).toEqual([
      "unknown",
      "unknown_expired",
    ]);
  });

  test("throws when the post is not unknown", () => {
    addReview();
    store.begin(target(), NOW);

    expect(() => store.expireUnknown("post-1", LATER)).toThrow();
  });
});

describe("settle for a draft of the factory", () => {
  test("writes the reason of waiting", () => {
    addReview();

    store.settle(
      target(),
      { state: "waiting_pending_review", reason: "factory_draft" },
      NOW,
    );

    expect(postRow()?.[1]).toBe("factory_draft");
  });
});

describe("listByWorkItem and the line comments", () => {
  function postWith(comments: readonly string[]) {
    addReview();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 1, nodeId: "PRR_1", url: null },
      NOW,
    );
    store.recordComments(
      "post-1",
      comments.map((id) => commentAt(id)),
    );
  }

  test("counts the line comments that were written with the review", () => {
    postWith(["PRRC_1", "PRRC_2"]);

    expect(store.listByWorkItem("item-1").get("run-1")?.lineComments).toBe(2);
  });

  test("says no line comments for a review that wrote only the body", () => {
    postWith([]);

    expect(store.listByWorkItem("item-1").get("run-1")?.lineComments).toBe(0);
  });

  test("does not know the line comments of a review that has no post", () => {
    addReview();

    expect(
      store.listByWorkItem("item-1").get("run-1")?.lineComments,
    ).toBeNull();
  });

  test("does not know the line comments before they are read back", () => {
    addReview();
    store.begin(target(), NOW);
    store.complete(
      "post-1",
      { draft: false, reason: null, reviewId: 1, nodeId: "PRR_1", url: null },
      NOW,
    );

    expect(
      store.listByWorkItem("item-1").get("run-1")?.lineComments,
    ).toBeNull();
  });
});

describe("listByWorkItem for a re-review", () => {
  // タスク `item-1`(PR_1)に、レビューの実行を足す。
  function addRun(
    suffix: string,
    trigger: "label" | "relabel" | "reply",
    createdAt: Date,
    headSha: string,
  ) {
    createSqliteRunRepository(db).add({
      id: `run-${suffix}`,
      workItemId: "item-1",
      attempt: Number(suffix),
      repository: "acme/blog",
      branch: `chore/afk-${suffix}`,
      startedAt: createdAt,
      extensionRepository: null,
      extensionSha: null,
    });
    createSqlitePullRequestReviewStore(db).record({
      id: `review-${suffix}`,
      pullRequestId: "PR_1",
      runId: `run-${suffix}`,
      headSha,
      viewerLogin: "me",
      configSha: "b".repeat(40),
      mode: "read_only",
      allowedMode: "read_only",
      trigger,
      draftPolicy: "others",
      createdAt,
    });
  }

  const T2 = new Date("2026-12-11T10:00:00.000Z");
  const T3 = new Date("2026-12-11T11:00:00.000Z");
  const T4 = new Date("2026-12-11T12:00:00.000Z");

  test("says that the first review follows no review", () => {
    addReview();

    expect(store.listByWorkItem("item-1").get("run-1")).toMatchObject({
      trigger: "label",
      followsHeadSha: null,
      replyStreak: 0,
    });
  });

  test("tells the head that the previous review looked at", () => {
    addReview();
    addRun("2", "relabel", NOW, "c".repeat(40));

    expect(store.listByWorkItem("item-1").get("run-2")).toMatchObject({
      trigger: "relabel",
      followsHeadSha: HEAD,
      replyStreak: 0,
    });
  });

  test("counts the re-reviews that replies started in a row, up to each run", () => {
    addReview();
    addRun("2", "reply", T2, "b".repeat(40));
    addRun("3", "reply", T3, "c".repeat(40));
    addRun("4", "relabel", T4, "d".repeat(40));

    expect(
      [...store.listByWorkItem("item-1")].map(([runId, view]) => [
        runId,
        view.replyStreak,
      ]),
    ).toEqual([
      ["run-1", 0],
      ["run-2", 1],
      ["run-3", 2],
      ["run-4", 0],
    ]);
  });

  test("skips a record whose trigger is not known", () => {
    addReview();
    addRun("2", "reply", T2, "b".repeat(40));
    db.run(
      sql`UPDATE pull_request_reviews SET trigger = 'odd' WHERE id = 'review-2'`,
    );

    addRun("3", "reply", T3, "c".repeat(40));

    expect(
      [...store.listByWorkItem("item-1")].map(([runId, view]) => [
        runId,
        view.replyStreak,
      ]),
    ).toEqual([
      ["run-1", 0],
      ["run-3", 1],
    ]);
  });
});
