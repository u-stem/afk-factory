import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  ReviewThreadResolveStore,
  ThreadResolveKey,
} from "@/server/application/ports/review-thread-resolve-store";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  BASE,
  type SeededRereview,
  seedRereview,
} from "@/server/infrastructure/db/review-thread-resolve.test-support";
import { createSqliteReviewThreadResolveStore } from "@/server/infrastructure/db/sqlite-review-thread-resolve-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-11T10:00:00.000Z");
const KEY: ThreadResolveKey = {
  reviewId: "review-2",
  findingIndex: 0,
  previousReviewId: "review-1",
};

let db: AppDatabase;
let store: ReviewThreadResolveStore;
let invalid: string[];

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteReviewThreadResolveStore(db);
  invalid = [];
});

afterEach(() => {
  db.$client.close();
});

function seed(options: SeededRereview = {}) {
  seedRereview(db, options);
}

function targets(sinceMs = 0) {
  return store.listTargets(sinceMs, (reviewId) => invalid.push(reviewId));
}

function rows(): unknown[][] {
  return db.values(
    sql`SELECT review_id, finding_index, previous_review_id, state, reason, attempts, updated_at FROM pull_request_review_thread_resolves ORDER BY finding_index`,
  );
}

describe("listTargets", () => {
  test("returns a finding that the re-review judged fixed, with the comment that the previous review wrote", () => {
    seed();

    expect(targets()).toEqual([
      {
        reviewId: "review-2",
        findingIndex: 0,
        previousReviewId: "review-1",
        commentNodeId: "comment-0",
        pullRequestId: "PR_1",
        repository: "acme/blog",
        number: 7,
        sentAt: BASE,
        requested: false,
        resolve: null,
      },
    ]);
  });

  test("returns the findings that are fixed, answered, withdrawn or accepted as declined", () => {
    seed({
      comments: [0, 1, 2, 3, 4, 5].map((index) => ({
        nodeId: `comment-${index}`,
        index,
      })),
      report: {
        previous: {
          reviewId: "review-1",
          verdicts: [
            { index: 0, verdict: "fixed" },
            { index: 1, verdict: "not_fixed" },
            { index: 2, verdict: "decline_accepted" },
            { index: 3, verdict: "decline_rejected" },
            { index: 4, verdict: "answered" },
            { index: 5, verdict: "withdrawn" },
          ],
        },
      },
    });

    expect(targets().map((target) => target.findingIndex)).toEqual([
      0, 2, 4, 5,
    ]);
  });

  test("does not return a finding that has no verdict", () => {
    seed({ report: { previous: { reviewId: "review-1", verdicts: [] } } });

    expect(targets()).toEqual([]);
  });

  test("does not return a finding that no inline comment of the previous review is tied to", () => {
    seed({ comments: [{ nodeId: "comment-0", index: null }] });

    expect(targets()).toEqual([]);
  });

  test("does not return a finding of a re-review that was not given the previous result", () => {
    seed({ report: { previous: null } });

    expect(targets()).toEqual([]);
  });

  test("does not return a finding of a report that stopped", () => {
    seed({ report: { outcome: "stopped", stopReason: "Unsafe." } });

    expect(targets()).toEqual([]);
  });

  test("does not return a finding of a report that has no structure", () => {
    seed({ report: { unstructured: true } });

    expect(targets()).toEqual([]);
  });

  test("does not return a finding of a report that cannot be read", () => {
    seed();
    db.run(sql`UPDATE runs SET review_report = 'odd' WHERE id = 'run-2'`);

    expect(targets()).toEqual([]);
  });

  test.each([
    "posted_draft",
    "held",
    "skipped",
    "failed",
    "posting",
    "unknown",
  ])("does not return a finding while the re-review is %s", (postState) => {
    seed({ postState });

    expect(targets()).toEqual([]);
  });

  test("does not return a finding of a re-review that has no post", () => {
    seed({ postState: null });

    expect(targets()).toEqual([]);
  });

  test("returns the time when the review was sent", () => {
    const sentAt = new Date(BASE.getTime() + 5000);
    seed({ sentAt });

    expect(targets().map((target) => target.sentAt)).toEqual([sentAt]);
  });

  test("does not return a finding of a re-review that was sent before the time given", () => {
    seed();

    expect(targets(BASE.getTime() + 1)).toEqual([]);
  });

  test("returns a finding of a re-review that was sent at the time given", () => {
    seed();

    expect(targets(BASE.getTime())).toHaveLength(1);
  });

  test("does not return a finding of a deleted item", () => {
    seed();
    db.run(sql`UPDATE work_items SET deleted_at = ${BASE.getTime()}`);

    expect(targets()).toEqual([]);
  });

  test("does not return a finding of a repository that is not registered any more", () => {
    seed();
    db.run(sql`DELETE FROM repositories`);

    expect(targets()).toEqual([]);
  });

  test("returns a finding of an item that is done", () => {
    seed();
    db.run(sql`UPDATE work_items SET status = 'done'`);

    expect(targets()).toHaveLength(1);
  });

  test("marks a re-review that a person asked to post", () => {
    seed({ requestedAt: BASE });

    expect(targets().map((target) => target.requested)).toEqual([true]);
  });

  test("returns the comment of the previous review, not a comment that the re-review wrote at the same position", () => {
    seed();
    db.run(
      sql`INSERT INTO pull_request_review_comments (github_node_id, post_id, finding_index) VALUES ('new-comment-0', 'post-2', 0)`,
    );

    expect(targets().map((target) => target.commentNodeId)).toEqual([
      "comment-0",
    ]);
  });

  test("returns a finding whose resolve failed, with the record of the failure", () => {
    seed();
    store.failResolve(KEY, "rejected", AT);

    expect(targets().map((target) => target.resolve)).toEqual([
      { state: "failed", reason: "rejected", attempts: 1, updatedAt: AT },
    ]);
  });

  test.each(["completeResolve", "skipResolve"] as const)(
    "does not return a finding after %s",
    (method) => {
      seed();
      if (method === "completeResolve") store.completeResolve(KEY, null, AT);
      else store.skipResolve(KEY, "pull_request_unreadable", AT);

      expect(targets()).toEqual([]);
    },
  );

  test("leaves out the re-review whose resolve record is not valid, and says which", () => {
    seed();
    store.failResolve(KEY, "rejected", AT);
    db.run(sql`UPDATE pull_request_review_thread_resolves SET state = 'odd'`);

    expect([targets(), invalid]).toEqual([[], ["review-2"]]);
  });

  test("leaves out the re-review whose resolve reason is not valid, and says which", () => {
    seed();
    store.failResolve(KEY, "rejected", AT);
    db.run(sql`UPDATE pull_request_review_thread_resolves SET reason = 'odd'`);

    expect([targets(), invalid]).toEqual([[], ["review-2"]]);
  });
});

describe("listByWorkItem", () => {
  test("returns the records of the resolves, by the run of the re-review", () => {
    seed();
    store.completeResolve(KEY, null, AT);

    expect(store.listByWorkItem("item-1")).toEqual(
      new Map([
        [
          "run-2",
          [{ state: "resolved", reason: null, attempts: 0, updatedAt: AT }],
        ],
      ]),
    );
  });

  test("returns the records in the order of the findings", () => {
    seed();
    store.failResolve({ ...KEY, findingIndex: 1 }, "rejected", AT);
    store.completeResolve(KEY, "thread_gone", AT);

    expect(
      store
        .listByWorkItem("item-1")
        .get("run-2")
        ?.map((r) => r.reason),
    ).toEqual(["thread_gone", "rejected"]);
  });

  test("returns nothing for a work item that has no record", () => {
    seed();

    expect(store.listByWorkItem("item-1")).toEqual(new Map());
  });

  test("returns nothing for another work item", () => {
    seed();
    store.completeResolve(KEY, null, AT);

    expect(store.listByWorkItem("item-2")).toEqual(new Map());
  });

  test("throws for a record whose state is not valid", () => {
    seed();
    store.completeResolve(KEY, null, AT);
    db.run(sql`UPDATE pull_request_review_thread_resolves SET state = 'odd'`);

    expect(() => store.listByWorkItem("item-1")).toThrow(
      "Invalid pull request review thread resolve row review-2/0: invalid_value",
    );
  });
});

describe("findUnreadReplies", () => {
  // 返信の記録を足す。`reviewId` は、数えた返信が結んだレビューの記録。
  function recorded(
    id: string,
    disposition: "counted" | "ignored",
    reviewId: string | null,
    reason = "no_write_access",
  ) {
    db.run(
      sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, reason, review_id, author_is_viewer, created_at, seen_at) VALUES (${id}, 'PR_1', 'comment-0', ${disposition}, ${disposition === "ignored" ? reason : null}, ${reviewId}, 0, ${BASE.getTime()}, ${BASE.getTime()})`,
    );
  }

  test("returns a reply that the factory did not record", () => {
    seed();

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(
      new Set(["reply-1"]),
    );
  });

  test("returns nothing for no reply", () => {
    seed();

    expect(store.findUnreadReplies("review-2", [])).toEqual(new Set());
  });

  test("does not return a reply that was counted and tied to the re-review", () => {
    seed();
    recorded("reply-1", "counted", "review-2");

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(new Set());
  });

  test("does not return a reply that was counted and tied to an earlier review", () => {
    seed();
    recorded("reply-1", "counted", "review-1");

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(new Set());
  });

  test("returns a reply that was counted and tied to a review after the re-review", () => {
    seed();
    recorded("reply-1", "counted", "review-2");

    expect(store.findUnreadReplies("review-1", ["reply-1"])).toEqual(
      new Set(["reply-1"]),
    );
  });

  test("returns a reply that was counted and not tied to a review yet", () => {
    seed();
    recorded("reply-1", "counted", null);

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(
      new Set(["reply-1"]),
    );
  });

  test("does not return a reply that the factory judged not to count", () => {
    seed();
    recorded("reply-1", "ignored", null);

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(new Set());
  });

  test("returns a reply that was left out because more than the limit arrived at once", () => {
    seed();
    recorded("reply-1", "ignored", null, "over_limit");

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(
      new Set(["reply-1"]),
    );
  });

  test("does not return a reply that was left out for another reason", () => {
    seed();
    recorded("reply-1", "ignored", null, "not_user");

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(new Set());
  });

  test("does not return a reply that the factory wrote", () => {
    seed();
    db.run(
      sql`INSERT INTO github_comments (kind, github_node_id, origin_run_id, disposition, seen_at) VALUES ('review_comment', 'reply-1', 'run-1', 'factory_posted', ${BASE.getTime()})`,
    );

    expect(store.findUnreadReplies("review-2", ["reply-1"])).toEqual(new Set());
  });

  test("does not return an inline comment that a review of the factory wrote", () => {
    seed();

    expect(store.findUnreadReplies("review-2", ["comment-0"])).toEqual(
      new Set(),
    );
  });

  test("returns the replies that were not read, and leaves out the ones that were", () => {
    seed();
    recorded("reply-1", "counted", "review-2");

    expect(store.findUnreadReplies("review-2", ["reply-1", "reply-2"])).toEqual(
      new Set(["reply-2"]),
    );
  });
});

describe("completeResolve", () => {
  test("writes that the factory resolved the thread, without a reason", () => {
    seed();

    store.completeResolve(KEY, null, AT);

    expect(rows()).toEqual([
      ["review-2", 0, "review-1", "resolved", null, 0, AT.getTime()],
    ]);
  });

  test.each(["already_resolved", "thread_gone"] as const)(
    "writes the reason %s",
    (reason) => {
      seed();

      store.completeResolve(KEY, reason, AT);

      expect(rows().map((row) => row[4])).toEqual([reason]);
    },
  );

  test("replaces a failure, and keeps the number of attempts", () => {
    seed();
    store.failResolve(KEY, "rejected", BASE);

    store.completeResolve(KEY, null, AT);

    expect(rows()).toEqual([
      ["review-2", 0, "review-1", "resolved", null, 1, AT.getTime()],
    ]);
  });

  test("does not rewrite a thread that is recorded as resolved", () => {
    seed();
    store.completeResolve(KEY, null, BASE);

    store.completeResolve(KEY, "already_resolved", AT);

    expect(rows().map((row) => [row[4], row[6]])).toEqual([
      [null, BASE.getTime()],
    ]);
  });
});

describe("skipResolve", () => {
  test("writes that the factory did not resolve the thread, and why", () => {
    seed();

    store.skipResolve(KEY, "pull_request_unreadable", AT);

    expect(rows()).toEqual([
      [
        "review-2",
        0,
        "review-1",
        "skipped",
        "pull_request_unreadable",
        0,
        AT.getTime(),
      ],
    ]);
  });

  test("does not rewrite a thread that is recorded as resolved", () => {
    seed();
    store.completeResolve(KEY, null, BASE);

    store.skipResolve(KEY, "pull_request_unreadable", AT);

    expect(rows().map((row) => row[3])).toEqual(["resolved"]);
  });
});

describe("failResolve", () => {
  test("counts one attempt for a refusal", () => {
    seed();

    store.failResolve(KEY, "rejected", AT);

    expect(rows()).toEqual([
      ["review-2", 0, "review-1", "failed", "rejected", 1, AT.getTime()],
    ]);
  });

  test("adds one attempt for each refusal that follows", () => {
    seed();
    store.failResolve(KEY, "rejected", BASE);

    store.failResolve(KEY, "unknown_outcome", AT);

    expect(rows().map((row) => [row[4], row[5]])).toEqual([
      ["unknown_outcome", 2],
    ]);
  });

  test("does not count a rate limit", () => {
    seed();

    store.failResolve(KEY, "rate_limited", AT);

    expect(rows().map((row) => row[5])).toEqual([0]);
  });

  test("does not count a wait for a reply that the re-review did not read", () => {
    seed();
    store.failResolve(KEY, "unread_reply", AT);

    expect(rows().map((row) => [row[3], row[4], row[5]])).toEqual([
      ["failed", "unread_reply", 0],
    ]);
  });

  test("does not count a rate limit after a refusal either", () => {
    seed();
    store.failResolve(KEY, "rejected", BASE);

    store.failResolve(KEY, "rate_limited", AT);

    expect(rows().map((row) => row[5])).toEqual([1]);
  });

  test("does not rewrite a thread that is recorded as resolved", () => {
    seed();
    store.completeResolve(KEY, null, BASE);

    store.failResolve(KEY, "rejected", AT);

    expect(rows().map((row) => row[3])).toEqual(["resolved"]);
  });
});
