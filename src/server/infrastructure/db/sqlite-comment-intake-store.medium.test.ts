import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type {
  CommentIntakeStore,
  ReceiveComments,
} from "@/server/application/ports/comment-intake-store";
import type { NewGithubEntry } from "@/server/domain/change-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { changeRequests } from "@/server/infrastructure/db/schema";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCommentIntakeStore } from "@/server/infrastructure/db/sqlite-comment-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const NOW = new Date("2026-12-02T00:00:00.000Z");
const LATER = new Date("2026-12-03T00:00:00.000Z");

let db: AppDatabase;
let store: CommentIntakeStore;

beforeEach(() => {
  db = openTestDatabase();
  store = createSqliteCommentIntakeStore(db);
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  for (const [id, status] of [
    ["item-a", "in_review"],
    ["item-b", "running"],
  ] as const) {
    items.add({
      id,
      source: "ui",
      title: `Title of ${id}`,
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      status,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id: `run-of-${id}`,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: `feature/afk-${id}`,
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

function entry(nodeId: string, body = `Body of ${nodeId}`): NewGithubEntry {
  return {
    id: `entry-of-${nodeId}`,
    kind: "issue_comment",
    body,
    github: {
      nodeId,
      databaseId: 1,
      threadNodeId: null,
      path: null,
      line: null,
      originalLine: null,
      startLine: null,
      diffHunk: null,
      commitOid: null,
      outdated: false,
      inForeignThread: false,
      commentedAt: CREATED_AT,
    },
  };
}

function receive(overrides: Partial<ReceiveComments> = {}) {
  return store.receive({
    workItemId: "item-a",
    originRunId: "run-of-item-a",
    newRequest: { id: "req-new", requestedAt: NOW },
    carried: [],
    entries: [entry("IC_1")],
    maxEntries: 50,
    at: NOW,
    ...overrides,
  });
}

function entryIds(): unknown[][] {
  return db.values(
    sql`SELECT id FROM change_request_entries ORDER BY change_request_id, position`,
  );
}

describe("enabledAt", () => {
  test("writes the given time on the first call and returns it", () => {
    expect(store.enabledAt(NOW)).toEqual(NOW);
  });

  test("keeps the first time on a later call", () => {
    store.enabledAt(NOW);

    expect(store.enabledAt(LATER)).toEqual(NOW);
  });
});

describe("findSeen", () => {
  test("returns the ingested and the skipped comments", () => {
    receive();
    store.recordSkipped(
      [{ kind: "review", nodeId: "PRR_1" }],
      "run-of-item-a",
      NOW,
    );

    expect(store.findSeen(["IC_1", "PRR_1", "IC_unknown"])).toEqual(
      new Set(["IC_1", "PRR_1"]),
    );
  });

  test("reads more ids than one chunk holds", () => {
    store.recordSkipped(
      [{ kind: "review", nodeId: "PRR_last" }],
      "run-of-item-a",
      NOW,
    );
    const ids = [
      ...Array.from({ length: 1200 }, (_, index) => `IC_${index}`),
      "PRR_last",
    ];

    expect(store.findSeen(ids)).toEqual(new Set(["PRR_last"]));
  });

  test("returns nothing for no ids", () => {
    expect(store.findSeen([])).toEqual(new Set());
  });
});

describe("recordSkipped", () => {
  test("writes the skipped comments with their disposition", () => {
    store.recordSkipped(
      [{ kind: "review_comment", nodeId: "PRRC_1" }],
      "run-of-item-a",
      NOW,
    );

    expect(
      db.values(
        sql`SELECT kind, github_node_id, origin_run_id, disposition FROM github_comments`,
      ),
    ).toEqual([["review_comment", "PRRC_1", "run-of-item-a", "skipped"]]);
  });

  test("keeps the first record of a comment", () => {
    receive();

    store.recordSkipped(
      [{ kind: "issue_comment", nodeId: "IC_1" }],
      "run-of-item-a",
      LATER,
    );

    expect(db.values(sql`SELECT disposition FROM github_comments`)).toEqual([
      ["ingested"],
    ]);
  });

  test("writes nothing for no comments", () => {
    store.recordSkipped([], "run-of-item-a", NOW);

    expect(db.values(sql`SELECT * FROM github_comments`)).toEqual([]);
  });
});

describe("receive", () => {
  test("creates a request from the comments of an item in review", () => {
    expect(receive({ entries: [entry("IC_1"), entry("IC_2")] })).toEqual({
      kind: "created",
      nodeIds: ["IC_1", "IC_2"],
    });
  });

  test("puts the carried entries before the comments of a new request", () => {
    receive({
      carried: [{ ...entry("IC_old"), id: "carried-1" }],
      entries: [entry("IC_1")],
    });

    expect(entryIds()).toEqual([["carried-1"], ["entry-of-IC_1"]]);
  });

  test("records the ingested comments in the ledger", () => {
    receive();

    expect(
      db.values(
        sql`SELECT kind, github_node_id, origin_run_id, disposition FROM github_comments`,
      ),
    ).toEqual([["issue_comment", "IC_1", "run-of-item-a", "ingested"]]);
  });

  test("appends to the queued request", () => {
    receive();

    expect(
      receive({
        newRequest: { id: "req-other", requestedAt: LATER },
        entries: [entry("IC_2")],
      }),
    ).toEqual({ kind: "appended", nodeIds: ["IC_2"] });
  });

  test("puts the carried entries in front of the appended ones, and counts them against the room", () => {
    receive();

    const result = receive({
      carried: [entry("IC_old")],
      entries: [entry("IC_2"), entry("IC_3")],
      maxEntries: 3,
    });

    expect(result).toEqual({ kind: "appended", nodeIds: ["IC_2"] });
    expect(entryIds()).toEqual([
      ["entry-of-IC_1"],
      ["entry-of-IC_old"],
      ["entry-of-IC_2"],
    ]);
  });

  test("numbers the appended entries after the existing ones", () => {
    receive();
    receive({ entries: [entry("IC_2")] });

    expect(entryIds()).toEqual([["entry-of-IC_1"], ["entry-of-IC_2"]]);
  });

  test("does not create a second request when one is queued", () => {
    receive();
    receive({ entries: [entry("IC_2")] });

    expect(db.values(sql`SELECT id FROM change_requests`)).toEqual([
      ["req-new"],
    ]);
  });

  test("refuses to append to a queued request of another pull request", () => {
    receive();

    expect(
      receive({ originRunId: "run-of-item-b", entries: [entry("IC_2")] }),
    ).toEqual({ kind: "refused" });
  });

  test("refuses to create a request for an item that is not in review", () => {
    expect(
      receive({ workItemId: "item-b", originRunId: "run-of-item-b" }),
    ).toEqual({ kind: "refused" });
  });

  test("writes nothing for an item that is not in review", () => {
    receive({ workItemId: "item-b", originRunId: "run-of-item-b" });

    expect(db.values(sql`SELECT * FROM github_comments`)).toEqual([]);
  });

  // 並んでいた依頼が、待っている間に実行を始めた。足さず、新しい依頼も作らない(タスクは確認待ちでなくなっている)。
  test("does not append to a request that started a run in the meantime", () => {
    receive();
    db.update(changeRequests)
      .set({ runId: "run-of-item-a" })
      .where(sql`id = 'req-new'`)
      .run();
    db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'item-a'`);

    expect(receive({ entries: [entry("IC_2")] })).toEqual({ kind: "refused" });
  });

  test("keeps the entries of a request that started a run", () => {
    receive();
    db.update(changeRequests)
      .set({ runId: "run-of-item-a" })
      .where(sql`id = 'req-new'`)
      .run();
    db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'item-a'`);
    receive({ entries: [entry("IC_2")] });

    expect(entryIds()).toEqual([["entry-of-IC_1"]]);
  });

  test("does not consume a comment that it refused", () => {
    receive({ workItemId: "item-b", originRunId: "run-of-item-b" });

    expect(store.findSeen(["IC_1"])).toEqual(new Set());
  });

  describe("a queued request of an item that left review", () => {
    // 並んでいる依頼が残ったまま、タスクが確認待ちを離れた(PR がマージされたなど)。足さない。
    test.each([
      ["moved on", "UPDATE work_items SET status = 'done' WHERE id = 'item-a'"],
      [
        "was deleted",
        "UPDATE work_items SET deleted_at = 1 WHERE id = 'item-a'",
      ],
    ])("refuses to append when the item %s", (_case, statement) => {
      receive();
      db.run(sql.raw(statement));

      expect(receive({ entries: [entry("IC_2")] })).toEqual({
        kind: "refused",
      });
    });

    test("keeps the entries that were there", () => {
      receive();
      db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'item-a'`);
      receive({ entries: [entry("IC_2")] });

      expect(entryIds()).toEqual([["entry-of-IC_1"]]);
    });

    test("does not consume the comment that it refused", () => {
      receive();
      db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'item-a'`);
      receive({ entries: [entry("IC_2")] });

      expect(store.findSeen(["IC_2"])).toEqual(new Set());
    });
  });

  test("refuses an item that was deleted", () => {
    db.run(sql`UPDATE work_items SET deleted_at = 1 WHERE id = 'item-a'`);

    expect(receive()).toEqual({ kind: "refused" });
  });

  test("writes nothing for a comment that is already in the ledger", () => {
    store.recordSkipped(
      [{ kind: "issue_comment", nodeId: "IC_1" }],
      "run-of-item-a",
      NOW,
    );

    expect(receive()).toEqual({ kind: "none" });
  });

  test("creates no request when every comment is already in the ledger", () => {
    store.recordSkipped(
      [{ kind: "issue_comment", nodeId: "IC_1" }],
      "run-of-item-a",
      NOW,
    );
    receive();

    expect(db.values(sql`SELECT id FROM change_requests`)).toEqual([]);
  });

  test("writes the comments that are not in the ledger when others are", () => {
    store.recordSkipped(
      [{ kind: "issue_comment", nodeId: "IC_1" }],
      "run-of-item-a",
      NOW,
    );

    expect(receive({ entries: [entry("IC_1"), entry("IC_2")] })).toEqual({
      kind: "created",
      nodeIds: ["IC_2"],
    });
  });

  test("keeps the oldest comments when there is no room for all", () => {
    receive({
      entries: [entry("IC_1"), entry("IC_2"), entry("IC_3")],
      maxEntries: 2,
    });

    expect(entryIds()).toEqual([["entry-of-IC_1"], ["entry-of-IC_2"]]);
  });

  test("does not consume the comments that did not fit", () => {
    receive({
      entries: [entry("IC_1"), entry("IC_2"), entry("IC_3")],
      maxEntries: 2,
    });

    expect(store.findSeen(["IC_3"])).toEqual(new Set());
  });

  test("counts the carried entries against the room of a new request", () => {
    receive({
      carried: [{ ...entry("IC_old"), id: "carried-1" }],
      entries: [entry("IC_1"), entry("IC_2")],
      maxEntries: 2,
    });

    expect(entryIds()).toEqual([["carried-1"], ["entry-of-IC_1"]]);
  });

  test("counts the entries of the queued request against the room", () => {
    receive({ entries: [entry("IC_1"), entry("IC_2")], maxEntries: 2 });

    expect(receive({ entries: [entry("IC_3")], maxEntries: 2 })).toEqual({
      kind: "none",
    });
  });

  test("adds a human's entry to the room that the queued request holds", () => {
    receive();
    createSqliteChangeRequestRepository(db).appendToQueued(
      "item-a",
      [{ id: "typed", kind: "screen", github: null, body: "Typed." }],
      50,
    );
    receive({ entries: [entry("IC_2")] });

    expect(entryIds()).toEqual([
      ["entry-of-IC_1"],
      ["typed"],
      ["entry-of-IC_2"],
    ]);
  });
});
