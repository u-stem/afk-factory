import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { eq, sql } from "drizzle-orm";

import type { PostTarget } from "@/server/application/ports/reply-post-store";
import { POST_RETRY_DELAY_MS } from "@/server/domain/post-attempt";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  beginOne,
  findingCommentId,
  type FindingThreadState,
  PUSHED_SHA as SHA,
  type SeededEntry,
  seedReplyRequest,
} from "@/server/infrastructure/db/reply-request.test-support";
import {
  changeRequestEntries,
  githubComments,
  githubPosts,
} from "@/server/infrastructure/db/schema";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import {
  migratedTemplate,
  openTestDatabase,
} from "@/server/infrastructure/db/test-database.test-support";

const NOW = new Date("2026-12-02T01:00:00.000Z");
const SINCE = new Date("2026-12-01T12:00:00.000Z").getTime();

let db: AppDatabase;
let seq: number;

beforeEach(() => {
  db = openTestDatabase();
  seq = 0;
});

afterEach(() => {
  db.$client.close();
});

function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

// タスクごとに、別の ID を振る。
function seed(
  options: Omit<Parameters<typeof seedReplyRequest>[1], "item"> & {
    readonly item?: string;
    readonly entries?: readonly SeededEntry[];
  } = {},
) {
  return seedReplyRequest(db, {
    ...options,
    item: options.item ?? nextId("item"),
  });
}

// 候補を読む。正しくない行の依頼の ID は、`invalid` に集める。
let invalid: string[] = [];

function listPostable() {
  invalid = [];
  return createSqliteReplyPostStore(db).listPostable(SINCE, (requestId) => {
    invalid.push(requestId);
  });
}

function target(request: string, entryId: string | null): PostTarget {
  return { requestId: request, entryId };
}

function posts(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, state, reason, attempts, comment_node_id, comment_url FROM github_posts ORDER BY id`,
  );
}

describe("enabledAt", () => {
  test("writes the given time on the first call and returns it", () => {
    expect(createSqliteReplyPostStore(db).enabledAt(NOW)).toEqual(NOW);
  });

  test("keeps the first time on a later call", () => {
    const store = createSqliteReplyPostStore(db);
    store.enabledAt(NOW);

    expect(store.enabledAt(new Date(NOW.getTime() + 1000))).toEqual(NOW);
  });
});

describe("listPostable", () => {
  test("returns a request that ended with its GitHub entries and their replies", () => {
    const { request, item, origin, run } = seed({
      entries: [
        {
          id: "e1",
          kind: "review_comment",
          reply: { kind: "fix", body: "Reply to e1" },
        },
        { id: "e2", kind: "issue_comment" },
      ],
    });

    expect(listPostable()).toEqual([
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
        findings: [],
        bodyFindings: [],
        notice: null,
      },
    ]);
  });

  test("never returns an entry that a person typed on the screen", () => {
    seed({
      entries: [
        { id: "typed", kind: "screen" },
        { id: "github", kind: "review" },
      ],
    });

    expect(
      listPostable().flatMap((request) =>
        request.entries.map((entry) => entry.id),
      ),
    ).toEqual(["github"]);
  });

  test("returns no request that has only entries typed on the screen", () => {
    seed({ entries: [{ id: "typed", kind: "screen" }] });

    expect(listPostable()).toEqual([]);
  });

  test.each(["conflict", "auto_conflict"] as const)(
    "never returns an entry of the kind %s, even when it has GitHub columns",
    (kind) => {
      seed({
        entries: [
          { id: "asked", kind },
          { id: "github", kind: "review" },
        ],
      });
      db.update(changeRequestEntries)
        .set({ githubNodeId: "NODE_asked", githubDatabaseId: 900 })
        .where(sql`id = 'asked'`)
        .run();

      expect(
        listPostable().flatMap((request) =>
          request.entries.map((entry) => entry.id),
        ),
      ).toEqual(["github"]);
    },
  );

  test("returns no request that has only an entry that the factory queued by itself", () => {
    seed({ entries: [{ id: "auto", kind: "auto_conflict" }] });

    expect(listPostable()).toEqual([]);
  });

  test("never returns an entry of a GitHub kind that lacks its GitHub ids", () => {
    seed({ entries: [{ id: "broken", kind: "issue_comment" }] });
    db.update(changeRequestEntries).set({ githubDatabaseId: null }).run();

    expect(listPostable()).toEqual([]);
  });

  test.each([
    ["a kind that it does not know", "weird", "text"],
    ["a kind without a body", "answer", null],
    ["a body without a kind", null, "text"],
  ])(
    "leaves out the request of a row with %s",
    (_name, replyKind, replyBody) => {
      seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
      db.update(changeRequestEntries).set({ replyKind, replyBody }).run();

      expect([listPostable(), invalid]).toEqual([[], ["request-of-item-1"]]);
    },
  );

  test("leaves out only the request of the row that is not valid", () => {
    seed({ item: "item-bad", entries: [{ id: "bad", kind: "issue_comment" }] });
    seed({ item: "item-ok", entries: [{ id: "ok", kind: "issue_comment" }] });
    db.update(changeRequestEntries)
      .set({ replyKind: "weird" })
      .where(eq(changeRequestEntries.id, "bad"))
      .run();

    expect([
      listPostable().map((request) => request.requestId),
      invalid,
    ]).toEqual([["request-of-item-ok"], ["request-of-item-bad"]]);
  });

  test("leaves out the request whose post has a state that it does not know", () => {
    const { request } = seed({
      entries: [{ id: "e1", kind: "issue_comment" }],
    });
    beginOne(createSqliteReplyPostStore(db), target(request, "e1"), "p1", NOW);
    db.update(githubPosts).set({ state: "weird" }).run();

    expect([listPostable(), invalid]).toEqual([[], [request]]);
  });

  test("leaves out the request whose post has a reason that it does not know", () => {
    const { request } = seed({
      entries: [{ id: "e1", kind: "issue_comment" }],
    });
    beginOne(createSqliteReplyPostStore(db), target(request, "e1"), "p1", NOW);
    db.update(githubPosts).set({ reason: "weird" }).run();

    expect([listPostable(), invalid]).toEqual([[], [request]]);
  });

  test("leaves out the request whose notice is not valid, and keeps the others", () => {
    const bad = seed({ item: "item-bad", result: "failed" });
    seed({ item: "item-ok", result: "failed" });
    beginOne(
      createSqliteReplyPostStore(db),
      target(bad.request, null),
      "p1",
      NOW,
    );
    db.update(githubPosts).set({ state: "weird" }).run();

    expect([
      listPostable().map((request) => request.requestId),
      invalid,
    ]).toEqual([["request-of-item-ok"], ["request-of-item-bad"]]);
  });

  test("reports nothing when every row is valid", () => {
    seed();

    expect([listPostable().length, invalid]).toEqual([1, []]);
  });

  test("returns an entry that has no reply yet with a null reply", () => {
    seed({ entries: [{ id: "e1", reply: null }] });

    expect(
      listPostable().map((request) =>
        request.entries.map((entry) => entry.reply),
      ),
    ).toEqual([[null]]);
  });

  test.each(["failed", "canceled"] as const)(
    "returns a request whose run %s",
    (result) => {
      seed({ result });

      expect(listPostable().map((request) => request.result)).toEqual([result]);
    },
  );

  test("does not return a request whose run is still running", () => {
    seed({ result: "running", finishedAt: null });

    expect(listPostable()).toEqual([]);
  });

  test("does not return a request whose run ended before the window", () => {
    seed({ finishedAt: new Date("2026-11-01T00:00:00.000Z") });

    expect(listPostable()).toEqual([]);
  });

  test("does not return a request of a deleted work item", () => {
    seed({ deleted: true });

    expect(listPostable()).toEqual([]);
  });

  test("does not return a request whose run has no pull request", () => {
    seed({ prNumber: null });

    expect(listPostable()).toEqual([]);
  });

  test("returns the records of the posts with the entries and the notice", () => {
    const { request } = seed({ result: "failed" });
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "entry-a-of-item-1"), "p1", NOW);
    beginOne(store, target(request, null), "p2", NOW);

    const [listed] = listPostable();

    expect([listed?.entries[0]?.post?.state, listed?.notice?.state]).toEqual([
      "posting",
      "posting",
    ]);
  });
});

describe("beginAll", () => {
  const BOTH = ["f1", "f2"] as const;

  function seedTwo() {
    return seed({
      entries: BOTH.map((id) => ({ id, kind: "review_finding" as const })),
    });
  }

  test("writes the intent of every target", () => {
    const { request } = seedTwo();

    createSqliteReplyPostStore(db).beginAll(
      BOTH.map((id) => ({ target: target(request, id), id: `p-${id}` })),
      NOW,
    );

    expect(posts().map((row) => row.slice(0, 4))).toEqual([
      ["f1", "posting", null, 1],
      ["f2", "posting", null, 1],
    ]);
  });

  test("writes nothing when one target cannot start", () => {
    const { request } = seedTwo();
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "f2"), "p2", NOW);
    store.fail(target(request, "f2"), "unknown_outcome", NOW);

    const begun = store.beginAll(
      BOTH.map((id) => ({ target: target(request, id), id: `q-${id}` })),
      NOW,
    );

    expect([begun, posts().map((row) => row.slice(0, 4))]).toEqual([
      false,
      [["f2", "failed", "unknown_outcome", 1]],
    ]);
  });

  test("starts a refused target again together with a new one, with the attempts counted", () => {
    const { request } = seedTwo();
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "f1"), "p1", NOW);
    store.fail(target(request, "f1"), "rejected", NOW);
    const later = new Date(NOW.getTime() + POST_RETRY_DELAY_MS);

    store.beginAll(
      BOTH.map((id) => ({ target: target(request, id), id: `q-${id}` })),
      later,
    );

    expect(posts().map((row) => row.slice(0, 4))).toEqual([
      ["f1", "posting", null, 2],
      ["f2", "posting", null, 1],
    ]);
  });
});

describe("beginAll with one target", () => {
  test("takes the right to post once", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);

    expect([
      beginOne(store, target(request, "entry-a-of-item-1"), "p1", NOW),
      beginOne(store, target(request, "entry-a-of-item-1"), "p2", NOW),
    ]).toEqual([true, false]);
  });

  // 一覧を読んだ後、書く前に、タスクが消された場合である。
  test("refuses the target of a deleted work item", () => {
    const { request } = seed({ deleted: true });

    expect(
      beginOne(
        createSqliteReplyPostStore(db),
        target(request, "entry-a-of-item-1"),
        "p1",
        NOW,
      ),
    ).toBe(false);
  });

  test("refuses a target whose request is not there", () => {
    seed();

    expect(
      beginOne(
        createSqliteReplyPostStore(db),
        target("no-such-request", "entry-a-of-item-1"),
        "p1",
        NOW,
      ),
    ).toBe(false);
  });

  test("writes nothing for the target of a deleted work item", () => {
    const { request } = seed({ deleted: true });

    beginOne(
      createSqliteReplyPostStore(db),
      target(request, "entry-a-of-item-1"),
      "p1",
      NOW,
    );

    expect(posts()).toEqual([]);
  });

  test("writes nothing for any target when one belongs to a deleted work item", () => {
    const alive = seed();
    const deleted = seed({ deleted: true });

    createSqliteReplyPostStore(db).beginAll(
      [
        { target: target(alive.request, "entry-a-of-item-1"), id: "p1" },
        { target: target(deleted.request, "entry-a-of-item-2"), id: "p2" },
      ],
      NOW,
    );

    expect(posts()).toEqual([]);
  });

  test("writes the intent before anything is posted", () => {
    const { request } = seed();

    beginOne(
      createSqliteReplyPostStore(db),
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
    beginOne(store, target(request, "entry-a-of-item-1"), "p1", NOW);

    expect(beginOne(store, target(request, null), "p2", NOW)).toBe(true);
  });

  test("gives the right of a notice only once per request", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, null), "p1", NOW);

    expect(beginOne(store, target(request, null), "p2", NOW)).toBe(false);
  });

  test("refuses a post that ended in any state but a rejection", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    const entry = target(request, "entry-a-of-item-1");
    beginOne(store, entry, "p1", NOW);
    store.complete(
      entry,
      {
        nodeId: "PRRC_1",
        url: null,
        kind: "issue_comment",
        originRunId: "origin-of-item-1",
      },
      NOW,
    );

    expect(
      beginOne(
        store,
        entry,
        "p2",
        new Date(NOW.getTime() + POST_RETRY_DELAY_MS),
      ),
    ).toBe(false);
  });
});

describe("a post whose outcome is unknown", () => {
  test("is not given a second right after a server restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "afktory-reply-posts-"));
    const path = join(dir, "app.db");
    try {
      db.$client.close();
      writeFileSync(path, migratedTemplate());
      db = openDatabase(path, { backup: false });
      const { request } = seed();
      const entry = target(request, "entry-a-of-item-1");
      beginOne(createSqliteReplyPostStore(db), entry, "p1", NOW);
      // GitHub を呼んだ後、結果を書く前にサーバーが止まった。同じファイルを開き直す。
      db.$client.close();
      db = openDatabase(path, { backup: false });
      const store = createSqliteReplyPostStore(db);

      expect(
        beginOne(store, entry, "p2", new Date(NOW.getTime() + 24 * 3_600_000)),
      ).toBe(false);
    } finally {
      db.$client.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("is written as unknown once it is old enough", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "entry-a-of-item-1"), "p1", NOW);

    store.abandonStale(NOW.getTime() + 1, new Date(NOW.getTime() + 2));

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "failed", "unknown_outcome", 1, null, null],
    ]);
  });

  test("is not retried after it is written as unknown", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.abandonStale(NOW.getTime() + 1, NOW);

    expect(
      beginOne(store, entry, "p2", new Date(NOW.getTime() + 24 * 3_600_000)),
    ).toBe(false);
  });

  test("is left as it is while it is younger than the limit", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "entry-a-of-item-1"), "p1", NOW);

    expect(store.abandonStale(NOW.getTime(), NOW)).toBe(0);
  });

  test("counts the rows that it wrote as unknown", () => {
    const { request } = seed();
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "entry-a-of-item-1"), "p1", NOW);
    beginOne(store, target(request, null), "p2", NOW);

    expect(
      store.abandonStale(NOW.getTime() + 1, new Date(NOW.getTime() + 2)),
    ).toBe(2);
  });
});

describe("fail", () => {
  test("lets a rejection be tried again after the delay", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);

    expect(
      beginOne(
        store,
        entry,
        "p2",
        new Date(NOW.getTime() + POST_RETRY_DELAY_MS),
      ),
    ).toBe(true);
  });

  test("counts the attempts of a retry", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);
    beginOne(store, entry, "p2", new Date(NOW.getTime() + POST_RETRY_DELAY_MS));

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "posting", null, 2, null, null],
    ]);
  });

  test("does not let a rejection be tried again before the delay", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);

    expect(
      beginOne(
        store,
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
      grants.push(beginOne(store, entry, `p${round}`, at));
      if (grants.at(-1) === true) store.fail(entry, "rejected", at);
      at = new Date(at.getTime() + POST_RETRY_DELAY_MS);
    }

    expect(grants).toEqual([true, true, true, false, false]);
  });

  test("does not count a rate limit as an attempt", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);

    store.fail(entry, "rate_limited", NOW);

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "failed", "rate_limited", 0, null, null],
    ]);
  });

  test("lets a rate-limited post be tried again after the delay, however often it hit the limit", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    let at = NOW;
    const grants: boolean[] = [];
    for (let round = 0; round < 6; round += 1) {
      grants.push(beginOne(store, entry, `p${round}`, at));
      store.fail(entry, "rate_limited", at);
      at = new Date(at.getTime() + POST_RETRY_DELAY_MS);
    }

    expect(grants).toEqual([true, true, true, true, true, true]);
  });

  test("does not let a rate-limited post be tried again before the delay", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rate_limited", NOW);

    expect(
      beginOne(
        store,
        entry,
        "p2",
        new Date(NOW.getTime() + POST_RETRY_DELAY_MS - 1),
      ),
    ).toBe(false);
  });

  test("keeps the attempts that rejections counted before a rate limit", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);
    const later = new Date(NOW.getTime() + POST_RETRY_DELAY_MS);
    beginOne(store, entry, "p2", later);

    store.fail(entry, "rate_limited", later);

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "failed", "rate_limited", 1, null, null],
    ]);
  });

  test("never lets a post of unknown outcome be tried again", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "unknown_outcome", NOW);

    expect(
      beginOne(store, entry, "p2", new Date(NOW.getTime() + 24 * 3_600_000)),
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
    nodeId: "PRRC_posted",
    url: "https://github.com/acme/web/pull/7#discussion_r1",
    kind: "review_comment" as const,
    originRunId: "origin-of-item-1",
  };

  test("writes the posted comment on the record of the post", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);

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

  test("writes the comment on the ledger so that the receipt never takes it", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);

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
    beginOne(store, entry, "p1", NOW);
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
        { state: "held", reason: "local_path" },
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
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rejected", NOW);

    store.settle(entry, { state: "held", reason: "leak_found" }, "p2", NOW);

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "held", "leak_found", 1, null, null],
    ]);
  });

  test("settles a post that hit a rate limit before", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    store.fail(entry, "rate_limited", NOW);

    store.settle(
      entry,
      { state: "skipped", reason: "head_changed" },
      "p2",
      NOW,
    );

    expect(posts()).toEqual([
      ["entry-a-of-item-1", "skipped", "head_changed", 0, null, null],
    ]);
  });

  test("does not overwrite a post that went through", () => {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);

    expect(
      store.settle(entry, { state: "held", reason: "local_path" }, "p2", NOW),
    ).toBe(false);
  });

  // 結果が分からない失敗は、書かれているかもしれない。保存先が、書き換えを断る。
  function failWithUnknownOutcome(how: "fail" | "abandonStale") {
    const { request } = seed();
    const entry = target(request, "entry-a-of-item-1");
    const store = createSqliteReplyPostStore(db);
    beginOne(store, entry, "p1", NOW);
    if (how === "fail") store.fail(entry, "unknown_outcome", NOW);
    else store.abandonStale(NOW.getTime() + 1, NOW);
    return { entry, store };
  }

  test.each(["fail", "abandonStale"] as const)(
    "refuses to overwrite a post whose outcome became unknown by %s",
    (how) => {
      const { entry, store } = failWithUnknownOutcome(how);

      expect(
        store.settle(entry, { state: "held", reason: "local_path" }, "p2", NOW),
      ).toBe(false);
    },
  );

  test.each(["fail", "abandonStale"] as const)(
    "keeps the record of a post whose outcome became unknown by %s",
    (how) => {
      const { entry, store } = failWithUnknownOutcome(how);

      store.settle(entry, { state: "held", reason: "local_path" }, "p2", NOW);

      expect(posts()).toEqual([
        ["entry-a-of-item-1", "failed", "unknown_outcome", 1, null, null],
      ]);
    },
  );
});

describe("listByWorkItem", () => {
  test("returns the records of the work item with their states", () => {
    const { request, item } = seed();
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "local_path" },
      "p1",
      NOW,
    );
    beginOne(store, target(request, null), "p2", NOW);

    expect(
      store.listByWorkItem(item).map((row) => [row.entryId, row.post.state]),
    ).toEqual([
      ["entry-a-of-item-1", "held"],
      [null, "posting"],
    ]);
  });

  test("returns a held record that has no reason, as the screen shows a held record of an older version", () => {
    const { request, item } = seed();
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "local_path" },
      "p1",
      NOW,
    );
    db.run(sql`UPDATE github_posts SET reason = NULL`);

    expect(
      store
        .listByWorkItem(item)
        .map((row) => [row.post.state, row.post.reason]),
    ).toEqual([["held", null]]);
  });

  test("does not return the records of another work item", () => {
    const first = seed();
    seed();
    createSqliteReplyPostStore(db).settle(
      target(first.request, "entry-a-of-item-1"),
      { state: "held", reason: "local_path" },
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
        { state: "held", reason: "local_path" },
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
      { state: "held", reason: "local_path" },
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
      extensionRepository: null,
      extensionSha: null,
      branch: "feature/afk-1",
      startedAt: NOW,
    });
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "entry-a-of-item-1"),
      { state: "held", reason: "local_path" },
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
      { state: "held", reason: "local_path" },
      "p1",
      NOW,
    );

    expect(store.listHeld()).toEqual([]);
  });
});

// レビューの指摘の中身。指摘の出どころと、指摘を書いたレビューの投稿の状態を足す。
function findingsOf(thread: FindingThreadState) {
  seed({
    entries: [
      {
        id: "f1",
        kind: "review_finding",
        reply: { kind: "fix", body: "Fixed." },
        finding: { thread },
      },
    ],
  });
  return listPostable().flatMap((request) => request.findings);
}

function bodyFindingsOf(
  finding: NonNullable<SeededEntry["finding"]>,
  options: { readonly reply?: SeededEntry["reply"] } = {},
) {
  seed({
    entries: [
      {
        id: "f1",
        kind: "review_finding",
        reply: options.reply === undefined ? FIXED : options.reply,
        finding,
      },
    ],
  });
  return listPostable().flatMap((request) => request.bodyFindings);
}

const FIXED = { kind: "fix", body: "Fixed." } as const;

describe("listPostable and the findings that the review wrote in its body", () => {
  test("returns a finding for the whole pull request with the review that holds it", () => {
    expect(bodyFindingsOf({ path: null, line: null })).toEqual([
      {
        id: "f1",
        reviewRunId: "review-run-of-f1",
        findingIndex: 0,
        label: "must",
        title: "Title",
        reviewDatabaseId: 9001,
        reviewPostRequested: false,
        reply: FIXED,
        post: null,
      },
    ]);
  });

  test("returns a finding that could not be placed in a line of the diff", () => {
    expect(
      bodyFindingsOf({ thread: "body_only" }).map((finding) => finding.id),
    ).toEqual(["f1"]);
  });

  test("returns a finding for the whole pull request of a review that kept no inline plan", () => {
    expect(
      bodyFindingsOf({ path: null, line: null, thread: "old" }).map(
        (finding) => finding.id,
      ),
    ).toEqual(["f1"]);
  });

  test("returns a finding for the whole pull request before the inline comments are read back", () => {
    expect(
      bodyFindingsOf({ path: null, line: null, thread: "unread" }).map(
        (finding) => finding.id,
      ),
    ).toEqual(["f1"]);
  });

  test("returns the label and the title of the finding as they were written", () => {
    expect(
      bodyFindingsOf({
        path: null,
        line: null,
        label: "imo",
        title: "T <b>",
      }).map((finding) => [finding.label, finding.title]),
    ).toEqual([["imo", "T <b>"]]);
  });

  test("returns a finding the run has not answered yet with no reply", () => {
    expect(
      bodyFindingsOf({ path: null, line: null }, { reply: null }).map(
        (finding) => finding.reply,
      ),
    ).toEqual([null]);
  });

  test("tells that the review was posted on the request of the user", () => {
    expect(
      bodyFindingsOf({ path: null, line: null, requested: true }).map(
        (finding) => finding.reviewPostRequested,
      ),
    ).toEqual([true]);
  });

  test("returns no ID of the review when the post record has none", () => {
    expect(
      bodyFindingsOf({
        path: null,
        line: null,
        reviewDatabaseId: null,
      }).map((finding) => finding.reviewDatabaseId),
    ).toEqual([null]);
  });

  test("keeps the position of the finding in the report", () => {
    expect(
      bodyFindingsOf({ path: null, line: null, index: 3 }).map(
        (finding) => finding.findingIndex,
      ),
    ).toEqual([3]);
  });

  test.each([
    ["a review that was not posted", "not_posted"],
    ["a review that was written as a draft", "draft"],
    ["a review that has no post record", "no_post"],
    ["a review whose item was removed for good", "run_gone"],
  ] as const)("leaves out the finding of %s", (_name, thread) => {
    expect(bodyFindingsOf({ path: null, line: null, thread })).toEqual([]);
  });

  test("leaves out a finding that was written as an inline comment", () => {
    expect(bodyFindingsOf({ thread: "mapped" })).toEqual([]);
  });

  test("leaves out a finding of a review that kept no inline plan when it has a file", () => {
    expect(bodyFindingsOf({ thread: "old" })).toEqual([]);
  });

  test("returns a request that has only findings in the body, with no GitHub entry", () => {
    seed({
      entries: [{ id: "f1", kind: "review_finding", finding: { path: null } }],
    });

    expect(
      listPostable().map((request) => [
        request.entries,
        request.findings,
        request.bodyFindings.length,
      ]),
    ).toEqual([[[], [], 1]]);
  });

  test("returns the post record of a finding", () => {
    const { request } = seed({
      entries: [{ id: "f1", kind: "review_finding", finding: { path: null } }],
    });
    const store = createSqliteReplyPostStore(db);
    store.settle(
      target(request, "f1"),
      { state: "skipped", reason: "head_changed" },
      "p1",
      NOW,
    );

    expect(
      listPostable().flatMap((found) =>
        found.bodyFindings.map((finding) => finding.post?.reason),
      ),
    ).toEqual(["head_changed"]);
  });

  test("leaves out the request whose finding has a label that it does not know", () => {
    const { request } = seed({
      entries: [
        {
          id: "f1",
          kind: "review_finding",
          finding: { path: null, label: "weird" },
        },
      ],
    });

    expect([listPostable(), invalid]).toEqual([[], [request]]);
  });
});

describe("listPostable and the findings of a review", () => {
  test("returns a finding with the inline comment that it was written in", () => {
    expect(findingsOf("mapped")).toEqual([
      {
        id: "f1",
        commentNodeId: findingCommentId("f1"),
        reviewPostRequested: false,
        reply: { kind: "fix", body: "Fixed." },
        post: null,
        resolve: null,
      },
    ]);
  });

  test("tells that the review of a finding was posted on the request of the user", () => {
    seed({
      entries: [
        {
          id: "f1",
          kind: "review_finding",
          reply: { kind: "fix", body: "Fixed." },
          finding: { requested: true },
        },
      ],
    });

    expect(
      listPostable().flatMap((request) =>
        request.findings.map((finding) => finding.reviewPostRequested),
      ),
    ).toEqual([true]);
  });

  test("tells that the review of a finding whose item was removed for good was not requested", () => {
    seed({
      entries: [
        {
          id: "f1",
          kind: "review_finding",
          reply: { kind: "fix", body: "Fixed." },
          finding: { thread: "run_gone", requested: true },
        },
      ],
    });

    expect(
      listPostable().flatMap((request) =>
        request.findings.map((finding) => finding.reviewPostRequested),
      ),
    ).toEqual([false]);
  });

  test("returns a request that has only findings, with no GitHub entry", () => {
    seed({
      entries: [
        { id: "typed", kind: "screen" },
        { id: "f1", kind: "review_finding", finding: {} },
      ],
    });

    expect(
      listPostable().map((request) => [
        request.entries,
        request.findings.length,
      ]),
    ).toEqual([[[], 1]]);
  });

  test.each([
    ["a review whose comments could not be tied to the finding", "unmapped"],
    ["a review that kept no inline plan", "old"],
    ["a review whose item was removed for good", "run_gone"],
  ] as const)("returns the finding of %s with no comment", (_name, thread) => {
    expect(findingsOf(thread).map((finding) => finding.commentNodeId)).toEqual([
      null,
    ]);
  });

  test.each([
    ["a review whose comments are not read back yet", "unread"],
    ["a finding that the review wrote in its body", "body_only"],
    ["a review that was not posted", "not_posted"],
    ["a review that has no post record", "no_post"],
  ] as const)("leaves out the finding of %s", (_name, thread) => {
    expect(findingsOf(thread)).toEqual([]);
  });

  test("leaves a finding for the whole pull request out of the findings with a thread", () => {
    seed({
      entries: [
        {
          id: "f1",
          kind: "review_finding",
          finding: { path: null, line: null },
        },
      ],
    });

    expect(listPostable().flatMap((request) => request.findings)).toEqual([]);
  });

  test("leaves out a finding that has no origin record", () => {
    seed({ entries: [{ id: "f1", kind: "review_finding" }] });

    expect(listPostable()).toEqual([]);
  });

  test("returns the post and the resolve record of a finding", () => {
    const { request } = seed({
      entries: [{ id: "f1", kind: "review_finding", finding: {} }],
    });
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "f1"), "p1", NOW);
    store.complete(
      target(request, "f1"),
      {
        nodeId: "PRRC_posted",
        url: null,
        kind: "review_comment",
        originRunId: "origin-of-item-1",
      },
      NOW,
    );
    store.failResolve("f1", "rejected", NOW);

    expect(
      listPostable().flatMap((found) =>
        found.findings.map((finding) => [finding.post?.state, finding.resolve]),
      ),
    ).toEqual([
      [
        "posted",
        { state: "failed", reason: "rejected", attempts: 1, updatedAt: NOW },
      ],
    ]);
  });

  test.each([
    ["a state that it does not know", "weird", null],
    ["a reason that it does not know", "failed", "weird"],
  ])("leaves out the request whose resolve has %s", (_name, state, reason) => {
    const { request } = seed({
      entries: [{ id: "f1", kind: "review_finding", finding: {} }],
    });
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "f1"), "p1", NOW);
    db.update(githubPosts)
      .set({
        resolveState: state,
        resolveReason: reason,
        resolveUpdatedAt: NOW,
      })
      .run();

    expect([listPostable(), invalid]).toEqual([[], [request]]);
  });

  test("leaves out the request whose resolve has no time", () => {
    const { request } = seed({
      entries: [{ id: "f1", kind: "review_finding", finding: {} }],
    });
    beginOne(createSqliteReplyPostStore(db), target(request, "f1"), "p1", NOW);
    db.update(githubPosts).set({ resolveState: "resolved" }).run();

    expect([listPostable(), invalid]).toEqual([[], [request]]);
  });
});

describe("the resolve of a thread", () => {
  function postedFinding() {
    const { request, item } = seed({
      entries: [{ id: "f1", kind: "review_finding", finding: {} }],
    });
    const store = createSqliteReplyPostStore(db);
    beginOne(store, target(request, "f1"), "p1", NOW);
    store.complete(
      target(request, "f1"),
      {
        nodeId: "PRRC_posted",
        url: null,
        kind: "review_comment",
        originRunId: "origin-of-item-1",
      },
      NOW,
    );
    return { store, item };
  }

  function resolveRows(): unknown[][] {
    return db.values(
      sql`SELECT resolve_state, resolve_reason, resolve_attempts, resolve_updated_at FROM github_posts`,
    );
  }

  test("writes that the thread was resolved", () => {
    const { store } = postedFinding();

    store.completeResolve("f1", null, NOW);

    expect(resolveRows()).toEqual([["resolved", null, 0, NOW.getTime()]]);
  });

  test.each(["already_resolved", "thread_gone"] as const)(
    "writes that the thread was done because of %s",
    (reason) => {
      const { store } = postedFinding();

      store.completeResolve("f1", reason, NOW);

      expect(resolveRows()).toEqual([["resolved", reason, 0, NOW.getTime()]]);
    },
  );

  test("writes that the thread was not resolved", () => {
    const { store } = postedFinding();

    store.skipResolve("f1", "head_changed", NOW);

    expect(resolveRows()).toEqual([
      ["skipped", "head_changed", 0, NOW.getTime()],
    ]);
  });

  test("writes that the thread was not resolved because someone else wrote in it", () => {
    const { store } = postedFinding();

    store.skipResolve("f1", "thread_has_replies", NOW);

    expect(resolveRows()).toEqual([
      ["skipped", "thread_has_replies", 0, NOW.getTime()],
    ]);
  });

  test("counts a refusal and an unknown outcome as an attempt", () => {
    const { store } = postedFinding();

    store.failResolve("f1", "rejected", NOW);
    store.failResolve("f1", "unknown_outcome", NOW);

    expect(resolveRows()).toEqual([
      ["failed", "unknown_outcome", 2, NOW.getTime()],
    ]);
  });

  test("does not count a rate limit as an attempt", () => {
    const { store } = postedFinding();

    store.failResolve("f1", "rate_limited", NOW);

    expect(resolveRows()).toEqual([
      ["failed", "rate_limited", 0, NOW.getTime()],
    ]);
  });

  test("writes the result over a failure that is tried again", () => {
    const { store } = postedFinding();
    store.failResolve("f1", "rejected", NOW);

    store.completeResolve("f1", null, NOW);

    expect(resolveRows()).toEqual([["resolved", null, 1, NOW.getTime()]]);
  });

  test("does not write over a result that is done", () => {
    const { store } = postedFinding();
    store.completeResolve("f1", null, NOW);

    expect(() => store.failResolve("f1", "rejected", NOW)).toThrow(
      "No posted reply to write the resolve of: f1",
    );
  });

  test("throws when the reply is not posted", () => {
    seed({ entries: [{ id: "f1", kind: "review_finding", finding: {} }] });

    expect(() =>
      createSqliteReplyPostStore(db).completeResolve("f1", null, NOW),
    ).toThrow("No posted reply to write the resolve of: f1");
  });

  test("returns the resolve record with the post record of the work item", () => {
    const { store, item } = postedFinding();
    store.completeResolve("f1", "already_resolved", NOW);

    expect(
      store.listByWorkItem(item).map((row) => [row.post.state, row.resolve]),
    ).toEqual([
      [
        "posted",
        {
          state: "resolved",
          reason: "already_resolved",
          attempts: 0,
          updatedAt: NOW,
        },
      ],
    ]);
  });
});
