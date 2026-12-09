import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import type { PostTarget } from "@/server/application/ports/reply-post-store";
import type { RunChanges } from "@/server/application/ports/run-repository";
import { POST_RETRY_DELAY_MS } from "@/server/domain/github-reply";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
  githubComments,
  githubPosts,
} from "@/server/infrastructure/db/schema";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const FINISHED_AT = new Date("2026-12-02T00:00:00.000Z");
const NOW = new Date("2026-12-02T01:00:00.000Z");
const SINCE = new Date("2026-12-01T12:00:00.000Z");
const SHA = "0123456789abcdef0123456789abcdef01234567";

let dir: string;
let db: AppDatabase;
let seq: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "afk-factory-reply-posts-"));
  db = openDatabase(join(dir, "app.db"));
  seq = 0;
});

afterEach(() => {
  db.$client.close();
  rmSync(dir, { recursive: true, force: true });
});

function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

type SeededEntry = {
  id: string;
  kind?: "screen" | "review_comment" | "review" | "issue_comment";
  reply?: "fix" | "answer" | "decline" | null;
};

// 作業項目、PR を作った実行、修正の実行、依頼、中身を足す。
function seed(
  options: {
    item?: string;
    status?: "in_review" | "running";
    result?: "succeeded" | "failed" | "canceled" | "running";
    finishedAt?: Date | null;
    prNumber?: number | null;
    entries?: readonly SeededEntry[];
    deleted?: boolean;
  } = {},
) {
  const item = options.item ?? nextId("item");
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  items.add({
    id: item,
    source: "ui",
    title: `Title of ${item}`,
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: options.status ?? "in_review",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  runs.add({
    id: `origin-of-${item}`,
    workItemId: item,
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: CREATED_AT,
  });
  runs.add({
    id: `revision-of-${item}`,
    workItemId: item,
    attempt: 2,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: FINISHED_AT,
  });
  const result = options.result ?? "succeeded";
  const changes: RunChanges = {
    originRunId: `origin-of-${item}`,
    result,
    finishedAt:
      options.finishedAt === undefined ? FINISHED_AT : options.finishedAt,
    prNumber: options.prNumber === undefined ? 7 : options.prNumber,
    pushedSha: SHA,
  };
  runs.update(`revision-of-${item}`, changes);
  const request = `request-of-${item}`;
  db.insert(changeRequests)
    .values({
      id: request,
      workItemId: item,
      originRunId: `origin-of-${item}`,
      requestedAt: CREATED_AT,
      runId: `revision-of-${item}`,
      withdrawnAt: null,
    })
    .run();
  (options.entries ?? [{ id: `entry-a-of-${item}` }]).forEach(
    (entry, position) => {
      const kind = entry.kind ?? "issue_comment";
      const reply = entry.reply === undefined ? "answer" : entry.reply;
      db.insert(changeRequestEntries)
        .values({
          id: entry.id,
          changeRequestId: request,
          position,
          kind,
          body: `Body of ${entry.id}`,
          githubNodeId: kind === "screen" ? null : `NODE_${entry.id}`,
          githubDatabaseId: kind === "screen" ? null : position + 100,
          threadNodeId: kind === "review_comment" ? `THREAD_${entry.id}` : null,
          commentedAt: kind === "screen" ? null : CREATED_AT,
          replyKind: reply,
          replyBody: reply === null ? null : `Reply to ${entry.id}`,
          repliedAt: reply === null ? null : FINISHED_AT,
        })
        .run();
    },
  );
  if (options.deleted === true) items.markDeleted(item, FINISHED_AT);
  return {
    item,
    request,
    origin: `origin-of-${item}`,
    run: `revision-of-${item}`,
  };
}

function target(request: string, entryId: string | null): PostTarget {
  return { requestId: request, entryId };
}

function posts(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, state, reason, attempts, comment_node_id, comment_url FROM github_posts ORDER BY id`,
  );
}

describe("listPostable", () => {
  test("returns a request that ended with its GitHub entries and their replies", () => {
    const { request, item, origin, run } = seed({
      entries: [
        { id: "e1", kind: "review_comment", reply: "fix" },
        { id: "e2", kind: "issue_comment", reply: "answer" },
      ],
    });

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([
      {
        requestId: request,
        workItemId: item,
        originRunId: origin,
        runId: run,
        result: "succeeded",
        repository: "acme/web",
        prNumber: 7,
        pushedSha: SHA,
        entries: [
          {
            id: "e1",
            kind: "review_comment",
            databaseId: 100,
            threadNodeId: "THREAD_e1",
            reply: { kind: "fix", body: "Reply to e1" },
            post: null,
          },
          {
            id: "e2",
            kind: "issue_comment",
            databaseId: 101,
            threadNodeId: null,
            reply: { kind: "answer", body: "Reply to e2" },
            post: null,
          },
        ],
        notice: null,
      },
    ]);
  });

  test("never returns an entry that a person typed on the screen", () => {
    seed({
      entries: [
        { id: "typed", kind: "screen", reply: "answer" },
        { id: "github", kind: "review" },
      ],
    });

    expect(
      createSqliteReplyPostStore(db)
        .listPostable(SINCE)
        .flatMap((request) => request.entries.map((entry) => entry.id)),
    ).toEqual(["github"]);
  });

  test("returns no request that has only entries typed on the screen", () => {
    seed({ entries: [{ id: "typed", kind: "screen" }] });

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([]);
  });

  test("never returns an entry of a GitHub kind that lacks its GitHub ids", () => {
    seed({ entries: [{ id: "broken", kind: "issue_comment" }] });
    db.update(changeRequestEntries).set({ githubDatabaseId: null }).run();

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([]);
  });

  test("returns an entry that has no reply yet with a null reply", () => {
    seed({ entries: [{ id: "e1", reply: null }] });

    expect(
      createSqliteReplyPostStore(db)
        .listPostable(SINCE)
        .map((request) => request.entries.map((entry) => entry.reply)),
    ).toEqual([[null]]);
  });

  test.each(["failed", "canceled"] as const)(
    "returns a request whose run %s",
    (result) => {
      seed({ result });

      expect(
        createSqliteReplyPostStore(db)
          .listPostable(SINCE)
          .map((request) => request.result),
      ).toEqual([result]);
    },
  );

  test("does not return a request whose run is still running", () => {
    seed({ result: "running", finishedAt: null });

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([]);
  });

  test("does not return a request whose run ended before the window", () => {
    seed({ finishedAt: new Date("2026-11-01T00:00:00.000Z") });

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([]);
  });

  test("does not return a request of a deleted work item", () => {
    seed({ deleted: true });

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([]);
  });

  test("does not return a request whose run has no pull request", () => {
    seed({ prNumber: null });

    expect(createSqliteReplyPostStore(db).listPostable(SINCE)).toEqual([]);
  });

  test("returns the records of the posts with the entries and the notice", () => {
    const { request } = seed({ result: "failed" });
    const store = createSqliteReplyPostStore(db);
    store.begin(target(request, "entry-a-of-item-1"), "p1", NOW);
    store.begin(target(request, null), "p2", NOW);

    const [listed] = store.listPostable(SINCE);

    expect([listed?.entries[0]?.post?.state, listed?.notice?.state]).toEqual([
      "posting",
      "posting",
    ]);
  });
});

describe("screenBodies", () => {
  test("returns the typed texts of every request of the pull request", () => {
    const { origin } = seed({
      entries: [
        { id: "typed", kind: "screen" },
        { id: "github", kind: "review" },
      ],
    });

    expect(createSqliteReplyPostStore(db).screenBodies(origin)).toEqual([
      "Body of typed",
    ]);
  });

  test("does not return the typed texts of another pull request", () => {
    seed({ entries: [{ id: "typed", kind: "screen" }] });

    expect(createSqliteReplyPostStore(db).screenBodies("other")).toEqual([]);
  });
});

describe("begin", () => {
  test("takes the right to post once", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);

    expect([
      store.begin(target(request, "entry-a-of-item-1"), "p1", NOW),
      store.begin(target(request, "entry-a-of-item-1"), "p2", NOW),
    ]).toEqual([true, false]);
  });

  test("writes the intent before anything is posted", () => {
    const { request } = seed();

    createSqliteReplyPostStore(db).begin(
      target(request, "entry-a-of-item-1"),
      "p1",
      NOW,
    );

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "posting", null, 1, null, null],
    ]);
  });

  test("keeps a notice apart from the posts of the entries", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    store.begin(target(request, "entry-a-of-item-1"), "p1", NOW);

    expect(store.begin(target(request, null), "p2", NOW)).toBe(true);
  });

  test("gives the right of a notice only once per request", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    store.begin(target(request, null), "p1", NOW);

    expect(store.begin(target(request, null), "p2", NOW)).toBe(false);
  });

  test("refuses a post that ended in any state but a rejection", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    const entry = target(request, "entry-a-of-item-1");
    store.begin(entry, "p1", NOW);
    store.complete(
      entry,
      {
        state: "posted",
        reason: null,
        nodeId: "PRRC_1",
        url: null,
        kind: "issue_comment",
        originRunId: "origin-of-item-1",
      },
      NOW,
    );

    expect(
      store.begin(entry, "p2", new Date(NOW.getTime() + POST_RETRY_DELAY_MS)),
    ).toBe(false);
  });
});

describe("a post whose outcome is unknown", () => {
  test("is not given a second right after a server restart", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    createSqliteReplyPostStore(db).begin(entry, "p1", NOW);
    // GitHub を呼んだ後、結果を書く前にサーバーが止まった。同じファイルを開き直す。
    db.$client.close();
    db = openDatabase(join(dir, "app.db"));
    const store = createSqliteReplyPostStore(db);

    expect(
      store.begin(entry, "p2", new Date(NOW.getTime() + 24 * 3_600_000)),
    ).toBe(false);
  });

  test("is written as unknown once it is old enough", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    store.begin(target(request, "entry-a-of-item-1"), "p1", NOW);

    store.abandonStale(
      new Date(NOW.getTime() + 1),
      new Date(NOW.getTime() + 2),
    );

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "failed", "unknown_outcome", 1, null, null],
    ]);
  });

  test("is not retried after it is written as unknown", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    store.abandonStale(new Date(NOW.getTime() + 1), NOW);

    expect(
      store.begin(entry, "p2", new Date(NOW.getTime() + 24 * 3_600_000)),
    ).toBe(false);
  });

  test("is left as it is while it is younger than the limit", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    store.begin(target(request, "entry-a-of-item-1"), "p1", NOW);

    expect(store.abandonStale(NOW, NOW)).toBe(0);
  });

  test("counts the rows that it wrote as unknown", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    store.begin(target(request, "entry-a-of-item-1"), "p1", NOW);
    store.begin(target(request, null), "p2", NOW);

    expect(
      store.abandonStale(
        new Date(NOW.getTime() + 1),
        new Date(NOW.getTime() + 2),
      ),
    ).toBe(2);
  });
});

describe("fail", () => {
  test("lets a rejection be tried again after the delay", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);

    expect(
      store.begin(entry, "p2", new Date(NOW.getTime() + POST_RETRY_DELAY_MS)),
    ).toBe(true);
  });

  test("counts the attempts of a retry", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);
    store.begin(entry, "p2", new Date(NOW.getTime() + POST_RETRY_DELAY_MS));

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "posting", null, 2, null, null],
    ]);
  });

  test("does not let a rejection be tried again before the delay", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);

    expect(
      store.begin(
        entry,
        "p2",
        new Date(NOW.getTime() + POST_RETRY_DELAY_MS - 1),
      ),
    ).toBe(false);
  });

  test("stops retrying at the limit of attempts", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    let at = NOW;
    const grants: boolean[] = [];
    for (let round = 0; round < 5; round += 1) {
      grants.push(store.begin(entry, `p${round}`, at));
      if (grants.at(-1) === true) store.fail(entry, "rejected", at);
      at = new Date(at.getTime() + POST_RETRY_DELAY_MS);
    }

    expect(grants).toEqual([true, true, true, false, false]);
  });

  test("never lets a post of unknown outcome be tried again", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    store.fail(entry, "unknown_outcome", NOW);

    expect(
      store.begin(entry, "p2", new Date(NOW.getTime() + 24 * 3_600_000)),
    ).toBe(false);
  });

  test("throws when no post is in progress", () => {
    const { request } = seed();

    expect(() =>
      createSqliteReplyPostStore(db).fail(
        target(request, "entry-a-of-item-1"),
        "rejected",
        NOW,
      ),
    ).toThrow("No post in progress");
  });
});

describe("complete", () => {
  const comment = {
    state: "posted" as const,
    reason: null,
    nodeId: "PRRC_posted",
    url: "https://github.com/acme/web/pull/7#discussion_r1",
    kind: "review_comment" as const,
    originRunId: "origin-of-item-1",
  };

  test("writes the posted comment on the record of the post", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);

    store.complete(entry, comment, NOW);

    expect(posts()).toEqual([
      [
        "entry-a-of-item-1",
        "posted",
        null,
        1,
        "PRRC_posted",
        "https://github.com/acme/web/pull/7#discussion_r1",
      ],
    ]);
  });

  test("writes a comment of the frame only with its reason", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);

    store.complete(
      entry,
      { ...comment, state: "posted_frame_only", reason: "comment_workflow" },
      NOW,
    );

    expect(posts()).toEqual([
      [
        "entry-a-of-item-1",
        "posted_frame_only",
        "comment_workflow",
        1,
        "PRRC_posted",
        "https://github.com/acme/web/pull/7#discussion_r1",
      ],
    ]);
  });

  test("writes the comment on the ledger so that the receipt never takes it", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);

    store.complete(entry, comment, NOW);

    expect(
      db.values(
        sql`SELECT kind, github_node_id, origin_run_id, disposition FROM github_comments`,
      ),
    ).toEqual([
      ["review_comment", "PRRC_posted", "origin-of-item-1", "factory_posted"],
    ]);
  });

  test("writes nothing on the ledger when no post is in progress", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);

    expect(() =>
      store.complete(target(request, "entry-a-of-item-1"), comment, NOW),
    ).toThrow("No post in progress");
  });

  test("writes nothing at all when no post is in progress", () => {
    const { request } = seed();
    try {
      createSqliteReplyPostStore(db).complete(
        target(request, "entry-a-of-item-1"),
        comment,
        NOW,
      );
    } catch {
      // 書く先がないので、受け取り記録にも、何も足されない。
    }

    expect(db.select().from(githubComments).all()).toEqual([]);
  });

  test("keeps the ledger row when the same node is written twice", () => {
    const { request } = seed();
    const entry = target(request, null);
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    db.insert(githubComments)
      .values({
        kind: "review_comment",
        githubNodeId: "PRRC_posted",
        originRunId: "origin-of-item-1",
        disposition: "ingested",
        seenAt: NOW,
      })
      .run();

    store.complete(entry, comment, NOW);

    expect(db.values(sql`SELECT disposition FROM github_comments`)).toEqual([
      ["ingested"],
    ]);
  });
});

describe("settle", () => {
  test("writes a held post without calling GitHub", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);

    expect(
      store.settle(
        target(request, "entry-a-of-item-1"),
        { state: "held", reason: "url" },
        "p1",
        NOW,
      ),
    ).toBe(true);
  });

  test("records the state and the reason with no attempt", () => {
    const { request } = seed();

    createSqliteReplyPostStore(db).settle(
      target(request, "entry-a-of-item-1"),
      { state: "skipped", reason: "head_changed" },
      "p1",
      NOW,
    );

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "skipped", "head_changed", 0, null, null],
    ]);
  });

  test("settles a post that was rejected before", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);

    store.settle(entry, { state: "held", reason: "leak_found" }, "p2", NOW);

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "held", "leak_found", 1, null, null],
    ]);
  });

  test("does not overwrite a post that went through", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    store.begin(entry, "p1", NOW);

    expect(
      store.settle(entry, { state: "held", reason: "url" }, "p2", NOW),
    ).toBe(false);
  });
});

describe("listByWorkItem", () => {
  test("returns the records of the work item with their states", () => {
    const { request, item } = seed();
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "url" },
      "p1",
      NOW,
    );
    store.begin(target(request, null), "p2", NOW);

    expect(
      store.listByWorkItem(item).map((row) => [row.entryId, row.post.state]),
    ).toEqual([
      ["entry-a-of-item-1", "held"],
      [null, "posting"],
    ]);
  });

  test("does not return the records of another work item", () => {
    const first = seed();
    seed();
    createSqliteReplyPostStore(db).settle(
      target(first.request, "entry-a-of-item-1"),
      { state: "held", reason: "url" },
      "p1",
      NOW,
    );

    expect(createSqliteReplyPostStore(db).listByWorkItem("item-2")).toEqual([]);
  });

  test("refuses a row with a state that it does not know", () => {
    const { request, item } = seed();
    db.insert(githubPosts)
      .values({
        id: "bad",
        changeRequestId: request,
        entryId: null,
        state: "weird",
        attempts: 0,
        updatedAt: NOW,
      })
      .run();

    expect(() => createSqliteReplyPostStore(db).listByWorkItem(item)).toThrow(
      "Invalid github post row bad: state invalid_value",
    );
  });

  test("refuses a row with a reason that it does not know", () => {
    const { request, item } = seed();
    db.insert(githubPosts)
      .values({
        id: "bad",
        changeRequestId: request,
        entryId: null,
        state: "held",
        reason: "weird",
        attempts: 0,
        updatedAt: NOW,
      })
      .run();

    expect(() => createSqliteReplyPostStore(db).listByWorkItem(item)).toThrow(
      "Invalid github post row bad: reason invalid_value",
    );
  });
});

describe("listHeld", () => {
  test("returns the run of a request with a held reply of an item in review", () => {
    const { request, item, run } = seed();
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "leak_found" },
      "p1",
      NOW,
    );

    expect(store.listHeld()).toEqual([{ runId: run, workItemId: item }]);
  });

  test("returns a request once however many replies are held", () => {
    const { request } = seed({
      entries: [{ id: "e1" }, { id: "e2" }],
    });
    const store = createSqliteReplyPostStore(db);
    for (const entry of ["e1", "e2"]) {
      store.settle(
        target(request, entry),
        { state: "held", reason: "url" },
        `p-${entry}`,
        NOW,
      );
    }

    expect(store.listHeld()).toHaveLength(1);
  });

  test("does not return a request whose replies were posted", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "skipped", reason: "head_changed" },
      "p1",
      NOW,
    );

    expect(store.listHeld()).toEqual([]);
  });

  test("does not return a request of an item that left review", () => {
    const { request } = seed({ status: "running" });
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "url" },
      "p1",
      NOW,
    );

    expect(store.listHeld()).toEqual([]);
  });

  test("does not return a request once a newer run has started", () => {
    const { request, item } = seed();
    createSqliteRunRepository(db).add({
      id: "newer",
      workItemId: item,
      attempt: 3,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: NOW,
    });
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "url" },
      "p1",
      NOW,
    );

    expect(store.listHeld()).toEqual([]);
  });

  test("does not return a request whose held post is the notice", () => {
    const { request } = seed({ result: "failed" });
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, null),
      { state: "held", reason: "url" },
      "p1",
      NOW,
    );

    expect(store.listHeld()).toEqual([]);
  });
});
