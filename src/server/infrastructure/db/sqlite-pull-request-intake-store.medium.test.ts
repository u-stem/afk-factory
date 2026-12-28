import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  PullRequestIntakeStore,
  PullRequestLocation,
} from "@/server/application/ports/pull-request-intake-store";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteReviewReplyStore } from "@/server/infrastructure/db/sqlite-review-reply-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { stringifyReviewReport } from "@/server/infrastructure/review-report";
import { systemClock } from "@/server/infrastructure/system-clock";

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Done.",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};
const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");
const LATER_LABELED_AT = new Date("2026-12-09T12:00:00.000Z");
const HEAD = "a".repeat(40);
const MOVED_HEAD = "b".repeat(40);
const NOW = new Date("2026-12-09T13:00:00.000Z");
const LATER = new Date("2026-12-09T14:00:00.000Z");

let db: AppDatabase;
let store: PullRequestIntakeStore;

beforeEach(() => {
  db = openTestDatabase();
  store = createSqlitePullRequestIntakeStore(db);
  // PR のリポジトリは、生きているプロダクトに、同じ GitHub の ID で登録してある。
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

function pullRequest(
  id = "PR_1",
  overrides: Partial<PullRequestLocation> = {},
): PullRequestLocation {
  return {
    id,
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 7,
    url: "https://github.com/acme/blog/pull/7",
    ...overrides,
  };
}

function item(id = "item-1", overrides: Partial<NewWorkItem> = {}) {
  return {
    id,
    title: "acme/blog#7 のレビュー",
    kind: "review",
    description: "",
    productId: null,
    repository: null,
    source: "github_pull_request",
    status: "todo",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } satisfies NewWorkItem;
}

function add(
  overrides: {
    pullRequest?: PullRequestLocation;
    item?: NewWorkItem;
    at?: Date;
  } = {},
) {
  return store.addItem({
    pullRequest: overrides.pullRequest ?? pullRequest(),
    item: overrides.item ?? item(),
    triggeredAt: LABELED_AT,
    headSha: HEAD,
    at: overrides.at ?? NOW,
  });
}

function decline(
  overrides: Partial<
    Parameters<PullRequestIntakeStore["recordDeclined"]>[1]
  > = {},
  target = pullRequest(),
) {
  store.recordDeclined(target, {
    reason: "labeled_by_other",
    triggeredAt: LABELED_AT,
    at: NOW,
    ...overrides,
  });
}

function itemCount(): unknown {
  return db.values(sql`SELECT count(*) FROM work_items`)[0]?.[0];
}

describe("addItem", () => {
  test("adds the work item with the origin of the pull request", () => {
    add();

    expect(
      db.values(sql`SELECT id, source, status, kind FROM work_items`),
    ).toEqual([["item-1", "github_pull_request", "todo", "review"]]);
  });

  test("records the pull request as added and ties it to the work item", () => {
    add();

    expect(store.findRecords(["PR_1"]).get("PR_1")).toEqual({
      disposition: "added",
      declineReason: null,
      triggeredAt: LABELED_AT,
      workItemId: "item-1",
    });
  });

  test("keeps where the pull request is and what started the review", () => {
    add();

    expect(
      db.values(
        sql`SELECT repository_full_name, repository_github_id, number, url, trigger FROM github_pull_requests`,
      ),
    ).toEqual([
      ["acme/blog", "R_1", 7, "https://github.com/acme/blog/pull/7", "label"],
    ]);
  });

  test("returns added", () => {
    expect(add()).toBe("added");
  });

  test("keeps the head of the pull request when the label was applied", () => {
    add();

    expect(
      db.values(sql`SELECT head_sha_at_label FROM github_pull_requests`),
    ).toEqual([[HEAD]]);
  });

  test("adds nothing for a pull request that was added before", () => {
    add();

    add({ item: item("item-2") });

    expect(itemCount()).toBe(1);
  });

  test("returns already_added for a pull request that was added before", () => {
    add();

    expect(add({ item: item("item-2") })).toBe("already_added");
  });

  test("turns a declined record into an added one", () => {
    decline();

    add();

    expect(store.findRecords(["PR_1"]).get("PR_1")).toMatchObject({
      disposition: "added",
      declineReason: null,
      workItemId: "item-1",
    });
  });

  test("writes neither the work item nor the record when the work item cannot be written", () => {
    add();

    expect(() =>
      add({ pullRequest: pullRequest("PR_2"), item: item() }),
    ).toThrow();

    expect(store.findRecords(["PR_2"]).size).toBe(0);
  });
});

// タスクの状態を、直に書き換える。状態ごとの扱いを確かめるため。
function setStatus(status: string, id = "item-1") {
  db.run(sql`UPDATE work_items SET status = ${status} WHERE id = ${id}`);
}

function relabel(
  replacement: NewWorkItem | null = null,
  overrides: { triggeredAt?: Date; headSha?: string | null } = {},
) {
  return store.relabel("PR_1", {
    triggeredAt: overrides.triggeredAt ?? LATER_LABELED_AT,
    headSha: overrides.headSha === undefined ? MOVED_HEAD : overrides.headSha,
    at: LATER,
    replacement,
  });
}

function statusOf(id = "item-1"): unknown {
  return db.values(sql`SELECT status FROM work_items WHERE id = ${id}`)[0]?.[0];
}

describe("relabel", () => {
  test.each(["todo", "on_hold", "failed", "canceled"])(
    "renews the head and the time of the label of an item that is %s",
    (status) => {
      add();
      setStatus(status);

      expect(relabel()).toBe("renewed");
      expect([
        store.findByWorkItem("item-1")?.headShaAtLabel,
        store.findRecords(["PR_1"]).get("PR_1")?.triggeredAt,
      ]).toEqual([MOVED_HEAD, LATER_LABELED_AT]);
    },
  );

  test("leaves the status of an item that is renewed", () => {
    add();

    relabel();

    expect(statusOf()).toBe("todo");
  });

  test("turns the trigger of a re-review that waits after a fix into a re-label", () => {
    add();
    db.run(sql`UPDATE github_pull_requests SET rereview_trigger = 'fix'`);

    relabel();

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([["relabel"]]);
  });

  test("keeps the trigger of a re-review that waits for a reply", () => {
    add();
    db.run(sql`UPDATE github_pull_requests SET rereview_trigger = 'reply'`);

    relabel();

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([["reply"]]);
  });

  test("moves a reported item back to todo and starts a re-review", () => {
    add();
    setStatus("reported");

    expect([relabel(), statusOf()]).toEqual(["rereview", "todo"]);
  });

  test("renews the consent of a reported item when it starts a re-review", () => {
    add();
    setStatus("reported");

    relabel();

    expect(store.findByWorkItem("item-1")?.headShaAtLabel).toBe(MOVED_HEAD);
  });

  test("records that the factory moved the item for a re-review", () => {
    add();
    setStatus("reported");

    relabel();

    expect(
      db.values(
        sql`SELECT from_status, to_status, reason, run_id FROM work_item_status_changes`,
      ),
    ).toEqual([["reported", "todo", "rereview", null]]);
  });

  test("leaves a request for a re-review by the label for the preparation", () => {
    add();
    setStatus("reported");

    relabel();

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([["relabel"]]);
  });

  test.each(["running", "paused", "awaiting_input", "in_review"])(
    "writes only the time of the label for an item that is %s",
    (status) => {
      add();
      setStatus(status);

      expect(relabel()).toBe("touched");
      expect([
        store.findByWorkItem("item-1")?.headShaAtLabel,
        store.findRecords(["PR_1"]).get("PR_1")?.triggeredAt,
      ]).toEqual([HEAD, LATER_LABELED_AT]);
    },
  );

  test("keeps the label that came while the review runs, with the head to consent to", () => {
    add();
    setStatus("running");

    relabel();

    expect(
      db.values(
        sql`SELECT relabel_pending_at, relabel_head_sha, rereview_trigger FROM github_pull_requests`,
      ),
    ).toEqual([[LATER.getTime(), MOVED_HEAD, null]]);
  });

  test("keeps no head when the label that came while the review runs is too old", () => {
    add();
    setStatus("running");

    relabel(null, { headSha: null });

    expect(
      db.values(sql`SELECT relabel_head_sha FROM github_pull_requests`),
    ).toEqual([[null]]);
  });

  test("forgets the label that was kept when the consent is renewed", () => {
    add();
    setStatus("running");
    relabel();
    setStatus("todo");

    relabel(null, { triggeredAt: new Date(LATER_LABELED_AT.getTime() + 1) });

    expect(
      db.values(
        sql`SELECT relabel_pending_at, relabel_head_sha FROM github_pull_requests`,
      ),
    ).toEqual([[null, null]]);
  });

  test("asks for a new item when the item is done", () => {
    add();
    setStatus("done");

    expect(relabel()).toBe("needs_replacement");
  });

  test("writes nothing when it asks for a new item", () => {
    add();
    setStatus("done");

    relabel();

    expect(store.findRecords(["PR_1"]).get("PR_1")?.triggeredAt).toEqual(
      LABELED_AT,
    );
  });

  test("asks for a new item when the item is deleted", () => {
    add();
    db.run(sql`UPDATE work_items SET deleted_at = ${NOW.getTime()}`);

    expect(relabel()).toBe("needs_replacement");
  });

  test("asks for a new item when the item was purged", () => {
    add();
    db.run(sql`UPDATE github_pull_requests SET work_item_id = NULL`);

    expect(relabel()).toBe("needs_replacement");
  });

  test("adds the new item and ties the pull request to it when the item is done", () => {
    add();
    setStatus("done");

    expect(relabel(item("item-2"))).toBe("replaced");
    expect([
      store.findByWorkItem("item-1"),
      store.findByWorkItem("item-2")?.headShaAtLabel,
    ]).toEqual([undefined, MOVED_HEAD]);
  });

  test("keeps the old item, which is done, as it was", () => {
    add();
    setStatus("done");

    relabel(item("item-2"));

    expect([statusOf("item-1"), statusOf("item-2")]).toEqual(["done", "todo"]);
  });

  test("drops a waiting re-review when it adds the new item", () => {
    add();
    setStatus("done");
    db.run(sql`UPDATE github_pull_requests SET rereview_trigger = 'reply'`);

    relabel(item("item-2"));

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([[null]]);
  });

  // 数えたが、まだ結んでいない返信を、1つ書く。
  function addCountedReply() {
    db.run(
      sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, reason, review_id, author_login, author_is_viewer, body, path, line, created_at, seen_at) VALUES ('reply-1', 'PR_1', 'comment-1', 'counted', NULL, NULL, 'bob', 0, 'Text', 'a.ts', 3, ${NOW.getTime()}, ${NOW.getTime()})`,
    );
  }

  function replyRow() {
    return db.values(
      sql`SELECT disposition, reason, body FROM pull_request_review_replies`,
    );
  }

  test("forgets the replies that were counted and not tied when it adds the new item", () => {
    add();
    setStatus("done");
    addCountedReply();

    relabel(item("item-2"));

    expect(replyRow()).toEqual([]);
  });

  test("forgets the replies that were counted and not tied when it starts a re-review", () => {
    add();
    setStatus("reported");
    addCountedReply();

    relabel();

    expect(replyRow()).toEqual([]);
  });

  test("makes a reply that was forgotten unseen again, so that the next read can count it", () => {
    add();
    setStatus("reported");
    addCountedReply();

    relabel();

    expect(createSqliteReviewReplyStore(db).findSeen(["reply-1"])).toEqual(
      new Set(),
    );
  });

  test("keeps the replies that were counted when it only renews the consent", () => {
    add();
    addCountedReply();

    relabel();

    expect(replyRow()).toEqual([["counted", null, "Text"]]);
  });

  test("returns unchanged for a declined record", () => {
    decline();

    expect(relabel()).toBe("unchanged");
  });

  test("returns unchanged for a pull request without a record", () => {
    expect(relabel()).toBe("unchanged");
  });

  test("renews the consent with no head when the label is too old", () => {
    add();

    relabel(null, { headSha: null });

    expect(store.findByWorkItem("item-1")?.headShaAtLabel).toBeNull();
  });
});

describe("listReportedItems", () => {
  test("lists a reported item with the place of its pull request", () => {
    add();
    setStatus("reported");

    expect(store.listReportedItems()).toEqual([
      {
        pullRequestId: "PR_1",
        repository: "acme/blog",
        number: 7,
        workItemId: "item-1",
        status: "reported",
      },
    ]);
  });

  test("lists nothing for an item that is not reported", () => {
    add();

    expect(store.listReportedItems()).toEqual([]);
  });

  // タスク `item-1` に、レビュー報告を持つ実行を足す。
  function addReportedRun() {
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, review_report)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0, '{}')`,
    );
  }

  test.each(["todo", "on_hold"])(
    "lists an item that is %s with a run that has a report, because it waits for a re-review",
    (status) => {
      add();
      addReportedRun();
      setStatus(status);

      expect(
        store.listReportedItems().map((reported) => reported.status),
      ).toEqual([status]);
    },
  );

  test("lists nothing for an item that is waiting and has no run with a report", () => {
    add();
    setStatus("todo");
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'failed', 0, 0, 0)`,
    );

    expect(store.listReportedItems()).toEqual([]);
  });

  test("lists nothing for a deleted item", () => {
    add();
    setStatus("reported");
    db.run(sql`UPDATE work_items SET deleted_at = ${NOW.getTime()}`);

    expect(store.listReportedItems()).toEqual([]);
  });

  test("lists nothing for a repository that is not registered any more", () => {
    add();
    setStatus("reported");
    db.run(sql`DELETE FROM repositories`);

    expect(store.listReportedItems()).toEqual([]);
  });

  test("lists the items in the order of the work items", () => {
    add();
    add({
      pullRequest: pullRequest("PR_2", { number: 8 }),
      item: item("item-2"),
    });
    setStatus("reported", "item-1");
    setStatus("reported", "item-2");
    db.run(sql`UPDATE work_items SET position = 5 WHERE id = 'item-1'`);
    db.run(sql`UPDATE work_items SET position = 1 WHERE id = 'item-2'`);

    expect(
      store.listReportedItems().map((reported) => reported.workItemId),
    ).toEqual(["item-2", "item-1"]);
  });
});

describe("adoptKeptRelabel", () => {
  // タスクの実行が始まる前(`NOW` の前)か後に、実行の間に受けた付け直しを残す。
  function keep(at: Date, headSha: string | null = MOVED_HEAD) {
    add();
    db.run(
      sql`UPDATE github_pull_requests SET relabel_pending_at = ${at.getTime()}, relabel_head_sha = ${headSha}`,
    );
  }

  function pending() {
    return db.values(
      sql`SELECT head_sha_at_label, relabel_pending_at, relabel_head_sha FROM github_pull_requests`,
    );
  }

  test("takes the head of a re-label that came before the run started, and forgets it", () => {
    keep(new Date(NOW.getTime() - 1000));

    store.adoptKeptRelabel("item-1", NOW);

    expect(pending()).toEqual([[MOVED_HEAD, null, null]]);
  });

  test("takes no head when the re-label could not give consent", () => {
    keep(new Date(NOW.getTime() - 1000), null);

    store.adoptKeptRelabel("item-1", NOW);

    expect(pending()).toEqual([[null, null, null]]);
  });

  test("keeps a re-label that came after the run started", () => {
    keep(new Date(NOW.getTime() + 1000));

    store.adoptKeptRelabel("item-1", NOW);

    expect(pending()).toEqual([[HEAD, NOW.getTime() + 1000, MOVED_HEAD]]);
  });

  test("changes nothing when no re-label was kept", () => {
    add();

    store.adoptKeptRelabel("item-1", NOW);

    expect(pending()).toEqual([[HEAD, null, null]]);
  });

  test("changes nothing for an item that has no pull request", () => {
    keep(new Date(NOW.getTime() - 1000));

    store.adoptKeptRelabel("item-9", NOW);

    expect(pending()).toEqual([[HEAD, NOW.getTime() - 1000, MOVED_HEAD]]);
  });
});

describe("startPendingRelabels", () => {
  function keep(headSha: string | null = MOVED_HEAD) {
    add();
    setStatus("running");
    relabel(null, { headSha });
    setStatus("reported");
  }

  test("moves a reported item back to todo for the label that was kept", () => {
    keep();

    expect([
      store.startPendingRelabels(LATER, { postingEnabled: true }),
      statusOf(),
    ]).toEqual([[{ repository: "acme/blog", number: 7 }], "todo"]);
  });

  test("records that the factory moved the item for a re-review", () => {
    keep();

    store.startPendingRelabels(LATER, { postingEnabled: true });

    expect(
      db.values(
        sql`SELECT from_status, to_status, reason, run_id FROM work_item_status_changes WHERE reason = 'rereview'`,
      ),
    ).toEqual([["reported", "todo", "rereview", null]]);
  });

  test("consents to the head that was kept and leaves a request for a re-review by the label", () => {
    keep();

    store.startPendingRelabels(LATER, { postingEnabled: true });

    expect(
      db.values(
        sql`SELECT head_sha_at_label, rereview_trigger, relabel_pending_at, relabel_head_sha FROM github_pull_requests`,
      ),
    ).toEqual([[MOVED_HEAD, "relabel", null, null]]);
  });

  test("consents to no head when none was kept", () => {
    keep(null);

    store.startPendingRelabels(LATER, { postingEnabled: true });

    expect(
      db.values(sql`SELECT head_sha_at_label FROM github_pull_requests`),
    ).toEqual([[null]]);
  });

  test("forgets the replies that were counted and not tied", () => {
    keep();
    db.run(
      sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, reason, review_id, author_login, author_is_viewer, body, path, line, created_at, seen_at) VALUES ('reply-1', 'PR_1', 'comment-1', 'counted', NULL, NULL, 'bob', 0, 'Text', 'a.ts', 3, ${NOW.getTime()}, ${NOW.getTime()})`,
    );

    store.startPendingRelabels(LATER, { postingEnabled: true });

    expect(
      db.values(sql`SELECT github_node_id FROM pull_request_review_replies`),
    ).toEqual([]);
  });

  // タスク `item-1` の、終わったレビューと、その投稿の記録を足す。状態を省くと、投稿の記録がない。
  function addPost(
    state: string | null,
    reason: string | null = null,
    attempts = 1,
    reviewReport: string | null = stringifyReviewReport(REPORT),
  ) {
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, review_report)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0, ${reviewReport})`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-1', 'run-1', 'PR_1', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
    );
    if (state === null) return;
    db.run(
      sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at) VALUES ('post-1', 'review-1', ${state}, ${reason}, ${attempts}, 0, 0, ${NOW.getTime()})`,
    );
  }

  test.each(["posted", "posted_draft", "held", "skipped", "discarded"])(
    "starts the re-review once the post of the finished review is %s",
    (state) => {
      keep();
      addPost(state);

      expect(
        store.startPendingRelabels(LATER, { postingEnabled: true }),
      ).toHaveLength(1);
    },
  );

  test.each([
    ["not written yet", null, null, 1],
    ["waiting for a draft of the user", "waiting_pending_review", null, 1],
    ["being written", "posting", null, 1],
    ["unknown and still checked", "unknown", null, 1],
    ["failed and tried again", "failed", "rejected", 1],
    ["failed for the limit of the rate", "failed", "rate_limited", 3],
  ] as const)(
    "waits while the post of the finished review is %s",
    (_case, state, reason, attempts) => {
      keep();
      addPost(state, reason, attempts);

      expect(
        store.startPendingRelabels(LATER, { postingEnabled: true }),
      ).toEqual([]);
    },
  );

  test.each([
    ["unknown and no more checked", "unknown", "unknown_expired", 1],
    ["failed and no more tried", "failed", "rejected", 3],
  ] as const)(
    "starts the re-review when the post is %s",
    (_case, state, reason, attempts) => {
      keep();
      addPost(state, reason, attempts);

      expect(
        store.startPendingRelabels(LATER, { postingEnabled: true }),
      ).toHaveLength(1);
    },
  );

  test.each([
    ["no report", null],
    ["a report that cannot be read back", "{"],
  ])(
    "starts the re-review when the finished review has %s, since it never gets a post",
    (_case, reviewReport) => {
      keep();
      addPost(null, null, 1, reviewReport);

      expect(
        store.startPendingRelabels(LATER, { postingEnabled: true }),
      ).toHaveLength(1);
    },
  );

  test("starts the re-review without a post when the posting is off", () => {
    keep();
    addPost(null);

    expect(
      store.startPendingRelabels(LATER, { postingEnabled: false }),
    ).toHaveLength(1);
  });

  test("starts the re-review of an item whose review has no record", () => {
    keep();

    expect(
      store.startPendingRelabels(LATER, { postingEnabled: true }),
    ).toHaveLength(1);
  });

  test("waits while the item is still running", () => {
    keep();
    setStatus("running");

    expect(store.startPendingRelabels(LATER, { postingEnabled: true })).toEqual(
      [],
    );
  });

  test("starts nothing when no label was kept", () => {
    add();
    setStatus("reported");

    expect(store.startPendingRelabels(LATER, { postingEnabled: true })).toEqual(
      [],
    );
  });

  test("starts nothing for a deleted item", () => {
    keep();
    db.run(sql`UPDATE work_items SET deleted_at = ${NOW.getTime()}`);

    expect(store.startPendingRelabels(LATER, { postingEnabled: true })).toEqual(
      [],
    );
  });

  test("starts nothing for a repository that is not registered any more", () => {
    keep();
    db.run(sql`DELETE FROM repositories`);

    expect(store.startPendingRelabels(LATER, { postingEnabled: true })).toEqual(
      [],
    );
  });

  test("starts a re-review only once", () => {
    keep();
    store.startPendingRelabels(LATER, { postingEnabled: true });
    setStatus("reported");

    expect(store.startPendingRelabels(LATER, { postingEnabled: true })).toEqual(
      [],
    );
  });
});

describe("recordDeclined", () => {
  test("keeps no head for a declined pull request", () => {
    decline();

    expect(
      db.values(sql`SELECT head_sha_at_label FROM github_pull_requests`),
    ).toEqual([[null]]);
  });

  test("records the reason, the time of the label and the time of the decision", () => {
    decline();

    expect(
      db.values(
        sql`SELECT disposition, decline_reason, triggered_at, decided_at, work_item_id FROM github_pull_requests`,
      ),
    ).toEqual([
      [
        "declined",
        "labeled_by_other",
        LABELED_AT.getTime(),
        NOW.getTime(),
        null,
      ],
    ]);
  });

  test("records an unknown time of the label as null", () => {
    decline({ triggeredAt: null });

    expect(store.findRecords(["PR_1"]).get("PR_1")?.triggeredAt).toBeNull();
  });

  test("overwrites an earlier declined record", () => {
    decline();

    decline({
      reason: "unverifiable",
      triggeredAt: LATER_LABELED_AT,
      at: LATER,
    });

    expect(store.findRecords(["PR_1"]).get("PR_1")).toEqual({
      disposition: "declined",
      declineReason: "unverifiable",
      triggeredAt: LATER_LABELED_AT,
      workItemId: null,
    });
  });

  test("leaves an added record as it is", () => {
    add();

    decline({ reason: "not_open" });

    expect(store.findRecords(["PR_1"]).get("PR_1")).toMatchObject({
      disposition: "added",
      declineReason: null,
    });
  });
});

describe("findRecords", () => {
  test("returns only the pull requests that have a record", () => {
    add();

    expect([...store.findRecords(["PR_1", "PR_9"]).keys()]).toEqual(["PR_1"]);
  });

  test("returns nothing for no id", () => {
    expect(store.findRecords([]).size).toBe(0);
  });

  test("reads more ids than one query takes", () => {
    add();
    const ids = Array.from({ length: 1200 }, (_, index) => `PR_x${index}`);

    expect([...store.findRecords([...ids, "PR_1"]).keys()]).toEqual(["PR_1"]);
  });

  test("throws for a row whose disposition is not known", () => {
    add();
    db.run(sql`UPDATE github_pull_requests SET disposition = 'odd'`);

    expect(() => store.findRecords(["PR_1"])).toThrow(
      "Invalid github pull request row PR_1: disposition invalid_value",
    );
  });

  test("throws for a declined row without a reason", () => {
    decline();
    db.run(sql`UPDATE github_pull_requests SET decline_reason = NULL`);

    expect(() => store.findRecords(["PR_1"])).toThrow(
      "Invalid github pull request row PR_1: declineReason invalid_value",
    );
  });

  test("throws for a row whose reason is not known", () => {
    decline();
    db.run(sql`UPDATE github_pull_requests SET decline_reason = 'odd'`);

    expect(() => store.findRecords(["PR_1"])).toThrow(
      "Invalid github pull request row PR_1: declineReason invalid_value",
    );
  });
});

describe("findByWorkItem", () => {
  test("returns the pull request that the work item came from", () => {
    add();

    expect(store.findByWorkItem("item-1")).toMatchObject(pullRequest());
  });

  test("returns the head that the label was applied to", () => {
    add();

    expect(store.findByWorkItem("item-1")?.headShaAtLabel).toBe(HEAD);
  });

  test("returns undefined for a work item that did not come from a pull request", () => {
    createSqliteWorkItemRepository(db).add(item("item-9", { source: "ui" }));

    expect(store.findByWorkItem("item-9")).toBeUndefined();
  });

  test("returns undefined once the link was cleared", () => {
    add();
    db.run(sql`UPDATE github_pull_requests SET work_item_id = NULL`);

    expect(store.findByWorkItem("item-1")).toBeUndefined();
  });

  test.each(["reply", "relabel"] as const)(
    "says that a re-review by %s is waiting",
    (trigger) => {
      add();
      db.run(
        sql`UPDATE github_pull_requests SET rereview_trigger = ${trigger}`,
      );

      expect(store.findByWorkItem("item-1")?.rereviewPending).toBe(trigger);
    },
  );

  test("says that a re-label was kept while a review ran", () => {
    add();
    setStatus("running");
    relabel();

    expect(store.findByWorkItem("item-1")?.relabelKept).toBe(true);
  });

  test("says that no re-label was kept", () => {
    add();

    expect(store.findByWorkItem("item-1")?.relabelKept).toBe(false);
  });

  test("says that no re-label is kept for an old item whose pull request a new item took", () => {
    add();
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0)`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-1', 'run-1', 'PR_1', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
    );
    db.run(
      sql`UPDATE github_pull_requests SET work_item_id = NULL, relabel_pending_at = ${NOW.getTime()}`,
    );

    expect(store.findByWorkItem("item-1")?.relabelKept).toBe(false);
  });

  test("says that no re-review is waiting", () => {
    add();

    expect(store.findByWorkItem("item-1")?.rereviewPending).toBeNull();
  });

  test("throws for a waiting request that is not a trigger of a re-review", () => {
    add();
    db.run(sql`UPDATE github_pull_requests SET rereview_trigger = 'label'`);

    expect(() => store.findByWorkItem("item-1")).toThrow(
      "Invalid github pull request row for the work item item-1: rereviewTrigger invalid_value",
    );
  });

  test("says that no re-review is waited for by an old item whose pull request a new item took", () => {
    add();
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0)`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-1', 'run-1', 'PR_1', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
    );
    setStatus("done");
    relabel(item("item-2"));
    db.run(sql`UPDATE github_pull_requests SET rereview_trigger = 'reply'`);

    expect([
      store.findByWorkItem("item-1")?.rereviewPending,
      store.findByWorkItem("item-2")?.rereviewPending,
    ]).toEqual([null, "reply"]);
  });

  test("says that the pull request is not taken over by another item", () => {
    add();

    expect(store.findByWorkItem("item-1")?.superseded).toBe(false);
  });

  // タスク `item-1` の実行を足し、その実行のレビューの記録を書く。
  function addReview(workItemId = "item-1") {
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', ${workItemId}, 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0)`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-1', 'run-1', 'PR_1', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
    );
  }

  test("finds the pull request of an item that a new item took over, and says so", () => {
    add();
    addReview();
    setStatus("done");
    relabel(item("item-2"));

    expect(store.findByWorkItem("item-1")).toMatchObject({
      ...pullRequest(),
      superseded: true,
    });
  });

  test("says that the pull request is the one of the new item for the new item", () => {
    add();
    addReview();
    setStatus("done");
    relabel(item("item-2"));

    expect(store.findByWorkItem("item-2")?.superseded).toBe(false);
  });

  test("finds the pull request of an item whose link was cleared, through its reviews", () => {
    add();
    addReview();
    db.run(sql`UPDATE github_pull_requests SET work_item_id = NULL`);

    expect(store.findByWorkItem("item-1")?.superseded).toBe(true);
  });
});

describe("listReviewItems", () => {
  // タスクの実行を足し、その実行のレビューの記録を書く。
  function addReview(workItemId: string, runId: string, reviewId: string) {
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES (${runId}, ${workItemId}, 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0)`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES (${reviewId}, ${runId}, 'PR_1', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
    );
  }

  test("returns the item that the pull request is linked to, with the id of the repository", () => {
    add();

    expect(store.listReviewItems("acme/blog", 7)).toEqual([
      { workItemId: "item-1", repositoryId: "R_1" },
    ]);
  });

  test("does not tell the letter case of the repository", () => {
    add();

    expect(store.listReviewItems("ACME/Blog", 7)).toEqual([
      { workItemId: "item-1", repositoryId: "R_1" },
    ]);
  });

  test("returns nothing for the same number in another repository", () => {
    add();

    expect(store.listReviewItems("acme/other", 7)).toEqual([]);
  });

  test("returns nothing for another number", () => {
    add();

    expect(store.listReviewItems("acme/blog", 8)).toEqual([]);
  });

  test("returns nothing for a pull request that was declined", () => {
    decline();

    expect(store.listReviewItems("acme/blog", 7)).toEqual([]);
  });

  test("returns the item that the link was cleared from, through its reviews", () => {
    add();
    addReview("item-1", "run-1", "review-1");
    db.run(sql`UPDATE github_pull_requests SET work_item_id = NULL`);

    expect(store.listReviewItems("acme/blog", 7)).toEqual([
      { workItemId: "item-1", repositoryId: "R_1" },
    ]);
  });

  test("returns both the old item and the new item that took over the pull request", () => {
    add();
    addReview("item-1", "run-1", "review-1");
    setStatus("done");
    relabel(item("item-2"));

    expect(
      store
        .listReviewItems("acme/blog", 7)
        .map((found) => found.workItemId)
        .toSorted(),
    ).toEqual(["item-1", "item-2"]);
  });

  test("returns an item once even when it reviewed the pull request twice", () => {
    add();
    addReview("item-1", "run-1", "review-1");
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-2', 'item-1', 2, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'succeeded', 0, 0, 0)`,
    );
    db.run(
      sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES ('review-2', 'run-2', 'PR_1', ${HEAD}, 'me', ${HEAD}, 'read_only', 'label', 'others', 0, ${NOW.getTime()})`,
    );

    expect(store.listReviewItems("acme/blog", 7)).toHaveLength(1);
  });

  test("returns the items of two pull requests of the same name and number, each with its own repository id", () => {
    add();
    add({
      pullRequest: pullRequest("PR_2", { repositoryId: "R_2" }),
      item: item("item-2"),
    });

    expect(
      store
        .listReviewItems("acme/blog", 7)
        .map((found) => `${found.workItemId}:${found.repositoryId}`)
        .toSorted(),
    ).toEqual(["item-1:R_1", "item-2:R_2"]);
  });
});

describe("listUnstartedItems", () => {
  test("returns a waiting review item", () => {
    add();

    expect(store.listUnstartedItems()).toEqual([
      {
        pullRequestId: "PR_1",
        repository: "acme/blog",
        number: 7,
        workItemId: "item-1",
        status: "todo",
      },
    ]);
  });

  test("returns a review item on hold, with its state", () => {
    add({ item: item("item-1", { status: "on_hold" }) });

    expect(store.listUnstartedItems().map((entry) => entry.status)).toEqual([
      "on_hold",
    ]);
  });

  test("orders the items by position", () => {
    add({ pullRequest: pullRequest("PR_1"), item: item("item-b") });
    add({ pullRequest: pullRequest("PR_2"), item: item("item-a") });

    expect(store.listUnstartedItems().map((entry) => entry.workItemId)).toEqual(
      ["item-b", "item-a"],
    );
  });

  test("orders the waiting items and the items on hold together by position", () => {
    add({
      pullRequest: pullRequest("PR_1"),
      item: item("item-held", { status: "on_hold" }),
    });
    add({ pullRequest: pullRequest("PR_2"), item: item("item-todo") });

    expect(store.listUnstartedItems().map((entry) => entry.workItemId)).toEqual(
      ["item-held", "item-todo"],
    );
  });

  test("leaves out an item that has a run", () => {
    add();
    db.run(
      sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd)
          VALUES ('run-1', 'item-1', 1, 'acme/blog', 'chore/afk-1', 'preparing', 0, 'failed', 0, 0, 0)`,
    );

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("leaves out an item that was marked as deleted", () => {
    add();
    createSqliteWorkItemRepository(db).markDeleted("item-1", NOW);

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("leaves out an item that is not waiting", () => {
    add({ item: item("item-1", { status: "reported" }) });

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("leaves out a pull request that was declined", () => {
    decline();

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("leaves out an item whose repository is no longer registered", () => {
    add();
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).removeRepository("p1", "r1", true);

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("leaves out an item whose product was deleted", () => {
    add();
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("p1", NOW);

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("leaves out an item that was canceled for a closed pull request and put back", () => {
    add();
    const workItems = createSqliteWorkItemRepository(db);
    workItems.finish("item-1", "todo", "canceled", {
      at: NOW,
      actor: "factory",
      reason: "pr_closed",
      runId: null,
    });
    workItems.setStatus("item-1", "canceled", "todo", {
      at: LATER,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    expect(store.listUnstartedItems()).toEqual([]);
  });

  test("returns an item that a person canceled and put back", () => {
    add();
    const workItems = createSqliteWorkItemRepository(db);
    workItems.finish("item-1", "todo", "canceled", {
      at: NOW,
      actor: "human",
      reason: "cancel",
      runId: null,
    });
    workItems.setStatus("item-1", "canceled", "todo", {
      at: LATER,
      actor: "human",
      reason: "retry",
      runId: null,
    });

    expect(store.listUnstartedItems()).toHaveLength(1);
  });
});

describe("pullRequestCancelReason", () => {
  test("tells that a newer item reviews the pull request when the last cancel was for that", () => {
    add();
    createSqliteWorkItemRepository(db).finish("item-1", "todo", "canceled", {
      at: NOW,
      actor: "factory",
      reason: "pr_taken",
      runId: null,
    });

    expect(store.pullRequestCancelReason("item-1")).toBe("pr_taken");
  });

  test("tells that the pull request was closed when the last cancel was for that", () => {
    add();
    createSqliteWorkItemRepository(db).finish("item-1", "todo", "canceled", {
      at: NOW,
      actor: "factory",
      reason: "pr_closed",
      runId: null,
    });

    expect(store.pullRequestCancelReason("item-1")).toBe("pr_closed");
  });

  test("is null when a person canceled", () => {
    add();
    createSqliteWorkItemRepository(db).finish("item-1", "todo", "canceled", {
      at: NOW,
      actor: "human",
      reason: "cancel",
      runId: null,
    });

    expect(store.pullRequestCancelReason("item-1")).toBeNull();
  });

  test("is null for an item that was never canceled", () => {
    add();

    expect(store.pullRequestCancelReason("item-1")).toBeNull();
  });

  test("follows the last cancel", () => {
    add();
    const workItems = createSqliteWorkItemRepository(db);
    workItems.finish("item-1", "todo", "canceled", {
      at: NOW,
      actor: "factory",
      reason: "pr_closed",
      runId: null,
    });
    workItems.setStatus("item-1", "canceled", "todo", {
      at: NOW,
      actor: "human",
      reason: "retry",
      runId: null,
    });
    workItems.finish("item-1", "todo", "canceled", {
      at: LATER,
      actor: "human",
      reason: "cancel",
      runId: null,
    });

    expect(store.pullRequestCancelReason("item-1")).toBeNull();
  });
});
