import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { SupersededReviewStore } from "@/server/application/ports/superseded-review-store";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  BASE,
  type SeededRereview,
  seedRereview,
} from "@/server/infrastructure/db/review-thread-resolve.test-support";
import { createSqliteSupersededReviewStore } from "@/server/infrastructure/db/sqlite-superseded-review-store";

const AT = new Date("2026-12-11T10:00:00.000Z");

let db: AppDatabase;
let store: SupersededReviewStore;

beforeEach(() => {
  db = openDatabase(":memory:");
  store = createSqliteSupersededReviewStore(db);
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

const postIds = (sinceMs = 0) =>
  store.listSuperseded(sinceMs).map(({ postId }) => postId);

describe("listSuperseded", () => {
  test("returns the previous review, not the newest one", () => {
    seed();

    expect(store.listSuperseded(0)).toEqual([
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

    expect(store.listSuperseded(0)[0]?.requested).toBe(true);
  });

  test("refuses a state that the domain does not know", () => {
    seed();
    db.run(
      sql`UPDATE pull_request_review_posts SET hide_state = 'failed' WHERE id = 'post-1'`,
    );

    expect(() => store.listSuperseded(0)).toThrow("invalid_hide");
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

    expect(store.listSuperseded(0)[0]?.hide).toEqual({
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
