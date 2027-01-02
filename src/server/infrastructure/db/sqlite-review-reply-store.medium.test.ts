import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  ReplyDecision,
  ReviewReplyStore,
} from "@/server/application/ports/review-reply-store";
import type { ReviewTrigger } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReviewReplyStore } from "@/server/infrastructure/db/sqlite-review-reply-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const NOW = new Date("2026-12-11T09:00:00.000Z");
const HEAD = "a".repeat(40);

let db: AppDatabase;
let store: ReviewReplyStore;

// タスク `item-1`(PR_1)に、レビューの実行を足す。`posted` なら、レビューを GitHub に書いた記録と、行のコメント `comment-<番号>` を足す。
function addReview(
  suffix: string,
  options: {
    readonly trigger?: ReviewTrigger;
    readonly createdAt: Date;
    readonly postState?: string | null;
    readonly comments?: readonly string[];
  },
) {
  const runId = `run-${suffix}`;
  createSqliteRunRepository(db).add({
    id: runId,
    workItemId: "item-1",
    attempt: Number(suffix),
    repository: "acme/blog",
    branch: `chore/afk-${suffix}`,
    startedAt: options.createdAt,
    extensionRepository: null,
    extensionSha: null,
  });
  createSqlitePullRequestReviewStore(db).record({
    id: `review-${suffix}`,
    pullRequestId: "PR_1",
    runId,
    headSha: HEAD,
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: "read_only",
    allowedMode: "read_only",
    trigger: options.trigger ?? "label",
    draftPolicy: "others",
    createdAt: options.createdAt,
  });
  const state = options.postState === undefined ? "posted" : options.postState;
  if (state === null) return;
  db.run(
    sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at) VALUES (${`post-${suffix}`}, ${`review-${suffix}`}, ${state}, NULL, 1, 0, 1, ${NOW.getTime()})`,
  );
  for (const comment of options.comments ?? []) {
    db.run(
      sql`INSERT INTO pull_request_review_comments (github_node_id, post_id) VALUES (${comment}, ${`post-${suffix}`})`,
    );
  }
}

function setStatus(status: string) {
  db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'item-1'`);
}

function decision(
  id: string,
  overrides: Partial<ReplyDecision> = {},
): ReplyDecision {
  return {
    id,
    reviewCommentId: "comment-1",
    createdAt: new Date("2026-12-11T10:00:00.000Z"),
    authorIsViewer: false,
    authorLogin: "bob",
    outcome: {
      kind: "counted",
      body: "Please look again.",
      path: "a.ts",
      line: 3,
    },
    ...overrides,
  };
}

function record(
  decisions: readonly ReplyDecision[],
  start = false,
  workItemId = "item-1",
) {
  return store.record({
    pullRequestId: "PR_1",
    workItemId,
    decisions,
    start,
    at: new Date("2026-12-11T11:00:00.000Z"),
  });
}

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteReviewReplyStore(db);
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
    headSha: HEAD,
    at: NOW,
  });
  setStatus("reported");
});

afterEach(() => {
  db.$client.close();
});

describe("listTargets", () => {
  test("returns the latest review that was posted, with the comments of the pull request", () => {
    addReview("1", { createdAt: NOW, comments: ["comment-1", "comment-2"] });

    expect(store.listTargets()).toEqual([
      {
        pullRequestId: "PR_1",
        repository: "acme/blog",
        number: 7,
        workItemId: "item-1",
        reviewId: "review-1",
        rootIds: new Set(["comment-1", "comment-2"]),
        factoryResolved: new Set(),
        streak: 0,
      },
    ]);
  });

  describe("the threads that the factory resolved", () => {
    const FIRST = new Date("2026-12-11T12:00:00.000Z");
    const SECOND = new Date("2026-12-11T13:00:00.000Z");

    // `comment-1` は前のレビューの位置 0 の指摘、`comment-2` は位置 1 の指摘である。
    function seedResolves() {
      addReview("1", {
        createdAt: NOW,
        comments: ["comment-1", "comment-2"],
      });
      addReview("2", { createdAt: new Date(NOW.getTime() + 60_000) });
      db.run(
        sql`UPDATE pull_request_review_comments SET finding_index = CASE github_node_id WHEN 'comment-1' THEN 0 ELSE 1 END`,
      );
    }

    function resolve(
      index: number,
      state: string,
      reason: string | null,
      at: Date,
      reviewId = "review-2",
    ) {
      db.run(
        sql`INSERT INTO pull_request_review_thread_resolves (review_id, finding_index, previous_review_id, state, reason, attempts, updated_at) VALUES (${reviewId}, ${index}, 'review-1', ${state}, ${reason}, 0, ${at.getTime()})`,
      );
    }

    function resolvedRoots() {
      return store.listTargets().map((target) => target.factoryResolved);
    }

    test("returns the comment that started the thread that the factory resolved", () => {
      seedResolves();
      resolve(0, "resolved", null, FIRST);

      expect(resolvedRoots()).toEqual([new Set(["comment-1"])]);
    });

    test("returns every thread that the factory resolved", () => {
      seedResolves();
      resolve(0, "resolved", null, FIRST);
      resolve(1, "resolved", null, SECOND);

      expect(resolvedRoots()).toEqual([new Set(["comment-1", "comment-2"])]);
    });

    test("returns a thread once when two re-reviews resolved it", () => {
      seedResolves();
      addReview("3", { createdAt: new Date(NOW.getTime() + 120_000) });
      resolve(0, "resolved", null, SECOND, "review-3");
      resolve(0, "resolved", null, FIRST);

      expect(resolvedRoots()).toEqual([new Set(["comment-1"])]);
    });

    test.each(["already_resolved", "thread_gone"])(
      "does not return a thread that was %s before the factory tried",
      (reason) => {
        seedResolves();
        resolve(0, "resolved", reason, FIRST);

        expect(resolvedRoots()).toEqual([new Set()]);
      },
    );

    test.each(["failed", "skipped"])(
      "does not return a thread whose resolve is %s",
      (state) => {
        seedResolves();
        resolve(0, state, "rejected", FIRST);

        expect(resolvedRoots()).toEqual([new Set()]);
      },
    );
  });

  describe("forgetFactoryResolved", () => {
    const AT = new Date("2026-12-11T12:00:00.000Z");

    function seedResolved() {
      addReview("1", {
        createdAt: NOW,
        comments: ["comment-1", "comment-2"],
      });
      addReview("2", { createdAt: new Date(NOW.getTime() + 60_000) });
      db.run(
        sql`UPDATE pull_request_review_comments SET finding_index = CASE github_node_id WHEN 'comment-1' THEN 0 ELSE 1 END`,
      );
      for (const index of [0, 1]) {
        db.run(
          sql`INSERT INTO pull_request_review_thread_resolves (review_id, finding_index, previous_review_id, state, reason, attempts, updated_at) VALUES ('review-2', ${index}, 'review-1', 'resolved', NULL, 0, ${AT.getTime()})`,
        );
      }
    }

    function reasons() {
      return db.values(
        sql`SELECT finding_index, reason FROM pull_request_review_thread_resolves ORDER BY finding_index`,
      );
    }

    test("marks the thread as resolved before the factory tried, and keeps the others", () => {
      seedResolved();

      store.forgetFactoryResolved(["comment-1"]);

      expect(reasons()).toEqual([
        [0, "already_resolved"],
        [1, null],
      ]);
    });

    test("takes the thread out of the threads that the factory resolved", () => {
      seedResolved();

      store.forgetFactoryResolved(["comment-1"]);

      expect(
        store.listTargets().map((target) => target.factoryResolved),
      ).toEqual([new Set(["comment-2"])]);
    });

    test("keeps the time of the record", () => {
      seedResolved();

      store.forgetFactoryResolved(["comment-1"]);

      expect(
        db.values(
          sql`SELECT updated_at FROM pull_request_review_thread_resolves WHERE finding_index = 0`,
        ),
      ).toEqual([[AT.getTime()]]);
    });

    test("does nothing for no comment", () => {
      seedResolved();

      store.forgetFactoryResolved([]);

      expect(reasons()).toEqual([
        [0, null],
        [1, null],
      ]);
    });

    test("does nothing for a thread that the factory did not resolve", () => {
      seedResolved();

      store.forgetFactoryResolved(["comment-9"]);

      expect(reasons()).toEqual([
        [0, null],
        [1, null],
      ]);
    });
  });

  test("returns nothing for an item that is not reported", () => {
    addReview("1", { createdAt: NOW });
    setStatus("done");

    expect(store.listTargets()).toEqual([]);
  });

  test("returns nothing for a deleted item", () => {
    addReview("1", { createdAt: NOW });
    db.run(sql`UPDATE work_items SET deleted_at = ${NOW.getTime()}`);

    expect(store.listTargets()).toEqual([]);
  });

  test("returns nothing for a repository that is not registered any more", () => {
    addReview("1", { createdAt: NOW });
    db.run(sql`DELETE FROM repositories`);

    expect(store.listTargets()).toEqual([]);
  });

  test.each(["posted_draft", "held", "posting", "failed"])(
    "returns nothing while the post is %s",
    (state) => {
      addReview("1", { createdAt: NOW, postState: state });

      expect(store.listTargets()).toEqual([]);
    },
  );

  test("returns nothing while the review has no post", () => {
    addReview("1", { createdAt: NOW, postState: null });

    expect(store.listTargets()).toEqual([]);
  });

  test("looks at the latest review only", () => {
    addReview("1", { createdAt: NOW, comments: ["comment-1"] });
    addReview("2", {
      createdAt: new Date(NOW.getTime() + 60_000),
      postState: "held",
    });

    expect(store.listTargets()).toEqual([]);
  });

  test("returns the comments of every post of the pull request", () => {
    addReview("1", { createdAt: NOW, comments: ["comment-1"] });
    addReview("2", {
      createdAt: new Date(NOW.getTime() + 60_000),
      comments: ["comment-9"],
    });

    expect(
      store.listTargets().map((target) => [...target.rootIds].toSorted()),
    ).toEqual([["comment-1", "comment-9"]]);
  });

  test("counts the reviews that replies started in a row", () => {
    addReview("1", { createdAt: NOW });
    addReview("2", {
      createdAt: new Date(NOW.getTime() + 60_000),
      trigger: "reply",
    });
    addReview("3", {
      createdAt: new Date(NOW.getTime() + 120_000),
      trigger: "reply",
    });

    expect(store.listTargets().map((target) => target.streak)).toEqual([2]);
  });

  test("starts to count again after a re-label", () => {
    addReview("1", { createdAt: NOW, trigger: "reply" });
    addReview("2", {
      createdAt: new Date(NOW.getTime() + 60_000),
      trigger: "relabel",
    });

    expect(store.listTargets().map((target) => target.streak)).toEqual([0]);
  });

  test("throws for a review whose trigger is not known", () => {
    addReview("1", { createdAt: NOW });
    db.run(sql`UPDATE pull_request_reviews SET trigger = 'odd'`);

    expect(() => store.listTargets()).toThrow(
      "Invalid pull request review row review-1: trigger invalid_value",
    );
  });

  test("returns nothing for an item that has no review of its own", () => {
    addReview("1", { createdAt: NOW });
    createSqliteWorkItemRepository(db).add({
      id: "item-0",
      title: "Other",
      kind: "review",
      description: "",
      productId: null,
      repository: null,
      source: "github_pull_request",
      status: "todo",
      createdAt: NOW,
      updatedAt: NOW,
    });
    db.run(sql`UPDATE runs SET work_item_id = 'item-0'`);

    expect(store.listTargets()).toEqual([]);
  });
});

describe("findSeen", () => {
  test("returns the replies that were recorded", () => {
    addReview("1", { createdAt: NOW });
    record([decision("reply-1"), decision("reply-2")]);

    expect(store.findSeen(["reply-1", "reply-3"])).toEqual(
      new Set(["reply-1"]),
    );
  });

  test("returns nothing for no ids", () => {
    expect(store.findSeen([])).toEqual(new Set());
  });
});

describe("findFactoryPosted", () => {
  function ledger(kind: string, nodeId: string, disposition: string) {
    addReview("9", { createdAt: NOW, postState: null });
    db.run(
      sql`INSERT INTO github_comments (kind, github_node_id, origin_run_id, disposition, seen_at) VALUES (${kind}, ${nodeId}, 'run-9', ${disposition}, ${NOW.getTime()})`,
    );
  }

  test("returns the replies that the factory posted in a thread", () => {
    ledger("review_comment", "reply-1", "factory_posted");

    expect(store.findFactoryPosted(["reply-1", "reply-2"])).toEqual(
      new Set(["reply-1"]),
    );
  });

  test("does not return a comment that the factory took in or skipped", () => {
    ledger("review_comment", "reply-1", "ingested");

    expect(store.findFactoryPosted(["reply-1"])).toEqual(new Set());
  });

  test("does not return a comment of another kind", () => {
    ledger("issue_comment", "reply-1", "factory_posted");

    expect(store.findFactoryPosted(["reply-1"])).toEqual(new Set());
  });

  test("returns nothing for no ids", () => {
    expect(store.findFactoryPosted([])).toEqual(new Set());
  });
});

describe("record", () => {
  test("keeps what was decided for a counted reply", () => {
    addReview("1", { createdAt: NOW });

    record([decision("reply-1", { authorIsViewer: true })]);

    expect(
      db.values(
        sql`SELECT github_node_id, pull_request_id, review_comment_id, disposition, reason, review_id, author_login, author_is_viewer, body, path, line, created_at, seen_at FROM pull_request_review_replies`,
      ),
    ).toEqual([
      [
        "reply-1",
        "PR_1",
        "comment-1",
        "counted",
        null,
        null,
        "bob",
        1,
        "Please look again.",
        "a.ts",
        3,
        new Date("2026-12-11T10:00:00.000Z").getTime(),
        new Date("2026-12-11T11:00:00.000Z").getTime(),
      ],
    ]);
  });

  test("keeps the reason, and no text and no name, for a reply that was ignored", () => {
    addReview("1", { createdAt: NOW });

    record([
      decision("reply-1", { outcome: { kind: "ignored", reason: "email" } }),
    ]);

    expect(
      db.values(
        sql`SELECT disposition, reason, author_login, body, path, line FROM pull_request_review_replies`,
      ),
    ).toEqual([["ignored", "email", null, null, null, null]]);
  });

  test("does not write a reply again", () => {
    addReview("1", { createdAt: NOW });
    record([decision("reply-1")]);

    record([
      decision("reply-1", { outcome: { kind: "ignored", reason: "email" } }),
    ]);

    expect(
      db.values(sql`SELECT disposition FROM pull_request_review_replies`),
    ).toEqual([["counted"]]);
  });

  test("returns recorded when it does not start a re-review", () => {
    addReview("1", { createdAt: NOW });

    expect(record([decision("reply-1")])).toBe("recorded");
  });

  test("leaves the item as it was when it does not start a re-review", () => {
    addReview("1", { createdAt: NOW });

    record([decision("reply-1")]);

    expect(
      db.values(sql`SELECT status FROM work_items WHERE id = 'item-1'`),
    ).toEqual([["reported"]]);
  });

  test("moves the item back to todo when it starts a re-review", () => {
    addReview("1", { createdAt: NOW });

    expect(record([decision("reply-1")], true)).toBe("started");
    expect(
      db.values(
        sql`SELECT status, finished_at FROM work_items WHERE id = 'item-1'`,
      ),
    ).toEqual([["todo", null]]);
  });

  test("records that the factory moved the item for a re-review", () => {
    addReview("1", { createdAt: NOW });

    record([decision("reply-1")], true);

    expect(
      db.values(
        sql`SELECT from_status, to_status, reason, run_id FROM work_item_status_changes ORDER BY id DESC LIMIT 1`,
      ),
    ).toEqual([["reported", "todo", "rereview", null]]);
  });

  test("leaves a request for a re-review by the reply for the preparation", () => {
    addReview("1", { createdAt: NOW });

    record([decision("reply-1")], true);

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([["reply"]]);
  });

  test("writes nothing when the item is no longer reported", () => {
    addReview("1", { createdAt: NOW });
    setStatus("done");

    expect(record([decision("reply-1")], true)).toBe("item_moved");
    expect(
      db.values(sql`SELECT count(*) FROM pull_request_review_replies`),
    ).toEqual([[0]]);
  });

  test("writes nothing when the item was deleted", () => {
    addReview("1", { createdAt: NOW });
    db.run(sql`UPDATE work_items SET deleted_at = ${NOW.getTime()}`);

    expect(record([decision("reply-1")], true)).toBe("item_moved");
  });

  test("does not leave the request for a re-review when the item moved", () => {
    addReview("1", { createdAt: NOW });
    setStatus("done");

    record([decision("reply-1")], true);

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([[null]]);
  });
});
