import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { SupersededReviewStore } from "@/server/application/ports/superseded-review-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  BASE,
  type SeededRereview,
  seedRereview,
} from "@/server/infrastructure/db/review-thread-resolve.test-support";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteSupersededReviewStore } from "@/server/infrastructure/db/sqlite-superseded-review-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-11T10:00:00.000Z");

let db: AppDatabase;
let store: SupersededReviewStore;
let invalid: string[];

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteSupersededReviewStore(db);
  invalid = [];
});

afterEach(() => {
  db.$client.close();
});

// 前のレビュー(`post-1`)と、後のレビュー(`post-2`)を足す。どちらも、GitHub の ID を持つ。
function seed(options: SeededRereview = {}) {
  seedRereview(db, options);
  db.run(
    sql`UPDATE pull_request_review_posts SET github_node_id = 'PRR_' || substr(id, 6)`,
  );
}

const superseded = (sinceMs = 0) =>
  store.listSuperseded(sinceMs, (postId) => invalid.push(postId));

const postIds = (sinceMs = 0) =>
  superseded(sinceMs).map(({ postId }) => postId);

// 前からある2件の後に、送ったレビューをもう1件(`post-3`)足す。
function seedThird(
  options: { pullRequestId?: string; sameTimeAs?: string } = {},
) {
  const { pullRequestId = "PR_1", sameTimeAs } = options;
  createSqliteRunRepository(db).add({
    id: "run-3",
    workItemId: "item-1",
    attempt: 3,
    repository: "acme/blog",
    branch: "chore/afk-3",
    startedAt: AT,
    extensionRepository: null,
    extensionSha: null,
  });
  createSqlitePullRequestReviewStore(db).record({
    id: "review-3",
    pullRequestId,
    runId: "run-3",
    headSha: "a".repeat(40),
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: "read_only",
    allowedMode: "read_only",
    trigger: "reply",
    draftPolicy: "others",
    createdAt: AT,
  });
  if (sameTimeAs !== undefined) {
    db.run(
      sql`UPDATE pull_request_reviews SET created_at = (SELECT created_at FROM pull_request_reviews WHERE id = ${sameTimeAs}) WHERE id = 'review-3'`,
    );
  }
  db.run(
    sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, github_node_id, comments_read, updated_at) VALUES ('post-3', 'review-3', 'posted', NULL, 1, 0, 'PRR_3', 1, ${AT.getTime()})`,
  );
}

describe("listSuperseded", () => {
  test("returns the previous review, not the newest one", () => {
    seed();

    expect(superseded()).toEqual([
      {
        postId: "post-1",
        reviewNodeId: "PRR_1",
        repository: "acme/blog",
        number: 7,
        requested: false,
        hide: null,
      },
    ]);
  });

  test.each([null, "posted_draft", "failed", "held"])(
    "returns nothing while the new review is %s",
    (postState) => {
      seed({ postState });

      expect(postIds()).toEqual([]);
    },
  );

  test("returns nothing when the previous review was not sent", () => {
    seed();
    db.run(
      sql`UPDATE pull_request_review_posts SET state = 'discarded' WHERE id = 'post-1'`,
    );

    expect(postIds()).toEqual([]);
  });

  test("returns nothing when the ID of the previous review is not known", () => {
    seed();
    db.run(
      sql`UPDATE pull_request_review_posts SET github_node_id = NULL WHERE id = 'post-1'`,
    );

    expect(postIds()).toEqual([]);
  });

  test("returns nothing when the new review was sent before the window", () => {
    seed({ sentAt: BASE });

    expect(postIds(BASE.getTime() + 1)).toEqual([]);
  });

  test("returns nothing when the item of the new review was deleted", () => {
    seed();
    db.run(
      sql`UPDATE work_items SET deleted_at = ${AT.getTime()} WHERE id = 'item-1'`,
    );

    expect(postIds()).toEqual([]);
  });

  test("tells that a human asked for the new review", () => {
    seed({ requestedAt: AT });

    expect(superseded()[0]?.requested).toBe(true);
  });

  test("tells that a human asked when only one of the newer reviews was asked for", () => {
    seed({ requestedAt: AT });
    seedThird();

    expect(superseded()[0]?.requested).toBe(true);
  });

  test("returns every review but the newest, the oldest first", () => {
    seed();
    seedThird();

    expect(postIds()).toEqual(["post-1", "post-2"]);
  });

  test("does not take a review that was added at the same time as newer", () => {
    seed();
    seedThird({ sameTimeAs: "review-2" });

    expect(postIds()).toEqual(["post-1"]);
  });

  test("does not take a review of another pull request as newer", () => {
    seed({ postState: null });
    db.run(sql`PRAGMA foreign_keys = OFF`);
    seedThird({ pullRequestId: "PR_2" });

    expect(postIds()).toEqual([]);
  });

  test("returns nothing when the repository is not registered any more", () => {
    seed();
    db.run(sql`UPDATE products SET deleted_at = ${AT.getTime()}`);

    expect(postIds()).toEqual([]);
  });

  test.each([
    ["a state that the domain does not know", "bogus", AT.getTime()],
    ["no time", "failed", null],
  ])("leaves out only the row with %s", (_name, state, updatedAt) => {
    seed();
    seedThird();
    db.run(
      sql`UPDATE pull_request_review_posts SET hide_state = ${state}, hide_updated_at = ${updatedAt} WHERE id = 'post-1'`,
    );

    expect([postIds(), invalid]).toEqual([["post-2"], ["post-1"]]);
  });
});

describe("recordHide", () => {
  test.each(["hidden", "gone"] as const)(
    "takes the review out of the list when it is %s",
    (state) => {
      seed();

      store.recordHide("post-1", state, AT);

      expect(postIds()).toEqual([]);
    },
  );

  test("counts the failures", () => {
    seed();

    store.recordHide("post-1", "failed", BASE);
    store.recordHide("post-1", "failed", AT);

    expect(superseded()[0]?.hide).toEqual({
      state: "failed",
      attempts: 2,
      updatedAt: AT,
    });
  });

  test("does not write over a review that was hidden", () => {
    seed();
    store.recordHide("post-1", "hidden", BASE);

    store.recordHide("post-1", "failed", AT);

    expect(
      db.values(
        sql`SELECT hide_state, hide_attempts FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([["hidden", 0]]);
  });

  test("keeps the time that the review was sent", () => {
    seed();

    store.recordHide("post-1", "hidden", AT);

    expect(
      db.values(
        sql`SELECT updated_at FROM pull_request_review_posts WHERE id = 'post-1'`,
      ),
    ).toEqual([[BASE.getTime()]]);
  });
});
