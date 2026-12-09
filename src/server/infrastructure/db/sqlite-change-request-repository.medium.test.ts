import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
} from "@/server/infrastructure/db/schema";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const REQUESTED_AT = new Date("2026-12-02T00:00:00.000Z");
const LATER = new Date("2026-12-03T00:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openDatabase(":memory:");
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  for (const id of ["item-a", "item-b"]) {
    items.add({
      id,
      source: "ui",
      title: `Title of ${id}`,
      kind: "feature",
      description: "",
      productId: null,
      repository: null,
      status: "todo",
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    runs.add({
      id: `run-of-${id}`,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: `feature/afk-${id}`,
      startedAt: CREATED_AT,
    });
  }
  runs.add({
    id: "run-revision",
    workItemId: "item-a",
    attempt: 2,
    repository: "acme/web",
    branch: "feature/afk-item-a",
    startedAt: CREATED_AT,
  });
});

afterEach(() => {
  db.$client.close();
});

function request(
  id: string,
  overrides: Partial<NewChangeRequest> = {},
): NewChangeRequest {
  return {
    id,
    workItemId: "item-a",
    originRunId: "run-of-item-a",
    entries: [{ id: `entry-of-${id}`, kind: "screen", body: "Fix the title." }],
    requestedAt: REQUESTED_AT,
    ...overrides,
  };
}

function repository() {
  return createSqliteChangeRequestRepository(db);
}

describe("createSqliteChangeRequestRepository", () => {
  test("reads back the request that it added", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(requests.findQueued("item-a")).toEqual({
      ...request("req-1"),
      entries: [
        {
          id: "entry-of-req-1",
          kind: "screen",
          body: "Fix the title.",
          reply: null,
        },
      ],
      runId: null,
      withdrawnAt: null,
    });
  });

  test("reads back the entries in the order that they were added", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          { id: "z-first", kind: "screen", body: "First." },
          { id: "a-second", kind: "review_comment", body: "Second." },
        ],
      }),
    );

    expect(
      requests.findQueued("item-a")?.entries.map((entry) => entry.body),
    ).toEqual(["First.", "Second."]);
  });

  test("numbers the entries from zero in the order that they were added", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          { id: "entry-1", kind: "screen", body: "First." },
          { id: "entry-2", kind: "screen", body: "Second." },
        ],
      }),
    );

    expect(
      db.values(sql`SELECT id, position FROM change_request_entries`),
    ).toEqual([
      ["entry-1", 0],
      ["entry-2", 1],
    ]);
  });

  test("refuses a request without entries and writes nothing", () => {
    const requests = repository();

    expect(() => requests.add(request("req-1", { entries: [] }))).toThrow(
      "Change request req-1 has no entries; a request needs at least one",
    );
  });

  test("writes no request when its entries cannot be written", () => {
    const requests = repository();

    expect(() =>
      requests.add(
        request("req-1", {
          entries: [
            { id: "entry-1", kind: "screen", body: "First." },
            { id: "entry-1", kind: "screen", body: "Same ID." },
          ],
        }),
      ),
    ).toThrow("UNIQUE constraint failed: change_request_entries.id");
    expect(db.values(sql`SELECT id FROM change_requests`)).toEqual([]);
  });

  test("finds nothing for an item without a request", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(requests.findQueued("item-b")).toBeUndefined();
  });

  test("does not find a request that started a run", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'req-1'`)
      .run();

    expect(requests.findQueued("item-a")).toBeUndefined();
  });

  test("does not find a withdrawn request", () => {
    const requests = repository();
    requests.add(request("req-1"));
    requests.withdrawQueued("item-a", LATER);

    expect(requests.findQueued("item-a")).toBeUndefined();
  });

  test("finds the queued request when an older one was withdrawn", () => {
    const requests = repository();
    requests.add(request("req-1"));
    requests.withdrawQueued("item-a", LATER);
    requests.add(request("req-2", { requestedAt: LATER }));

    expect(requests.findQueued("item-a")?.id).toBe("req-2");
  });

  test("refuses a second queued request of the same item", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(() =>
      requests.add(request("req-2", { requestedAt: LATER })),
    ).toThrow("UNIQUE constraint failed: change_requests.work_item_id");
  });

  test("accepts a queued request of another item", () => {
    const requests = repository();
    requests.add(request("req-1"));

    requests.add(
      request("req-2", { workItemId: "item-b", originRunId: "run-of-item-b" }),
    );

    expect(requests.findQueued("item-b")?.id).toBe("req-2");
  });

  test("accepts a new request after the earlier one started a run", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'req-1'`)
      .run();

    requests.add(request("req-2", { requestedAt: LATER }));

    expect(requests.findQueued("item-a")?.id).toBe("req-2");
  });

  test("withdraws the queued request and records the time", () => {
    const requests = repository();
    requests.add(request("req-1"));

    requests.withdrawQueued("item-a", LATER);

    expect(db.values(sql`SELECT withdrawn_at FROM change_requests`)).toEqual([
      [LATER.getTime()],
    ]);
  });

  test("answers true when it withdrew a request", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(requests.withdrawQueued("item-a", LATER)).toBe(true);
  });

  test("answers false when there is no queued request", () => {
    expect(repository().withdrawQueued("item-a", LATER)).toBe(false);
  });

  test("does not withdraw a request that started a run", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'req-1'`)
      .run();

    expect(requests.withdrawQueued("item-a", LATER)).toBe(false);
  });

  test("does not withdraw the request of another item", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        workItemId: "item-b",
        originRunId: "run-of-item-b",
      }),
    );

    expect(requests.withdrawQueued("item-a", LATER)).toBe(false);
  });

  test("stops on a row with an entry kind that the domain does not know", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequestEntries).set({ kind: "agent" }).run();

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row entry-of-req-1: kind invalid_value",
    );
  });

  test("stops on a queued row without entries", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.delete(changeRequestEntries).run();

    expect(() => requests.listQueued()).toThrow(
      "Invalid change request row req-1: entries missing",
    );
  });
});

describe("findByRunId", () => {
  test("finds the request that started the run", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests).set({ runId: "run-revision" }).run();

    expect(requests.findByRunId("run-revision")?.id).toBe("req-1");
  });

  test("finds nothing for a run that no request started", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(requests.findByRunId("run-revision")).toBeUndefined();
  });

  test("stops on a row with an entry kind that the domain does not know", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests).set({ runId: "run-revision" }).run();
    db.update(changeRequestEntries).set({ kind: "agent" }).run();

    expect(() => requests.findByRunId("run-revision")).toThrow(
      "Invalid change request entry row entry-of-req-1: kind invalid_value",
    );
  });
});

describe("listQueued", () => {
  test("lists the queued requests of every item from the oldest", () => {
    const requests = repository();
    requests.add(request("req-2", { requestedAt: LATER }));
    requests.add(
      request("req-1", {
        workItemId: "item-b",
        originRunId: "run-of-item-b",
      }),
    );

    expect(requests.listQueued().map((queued) => queued.id)).toEqual([
      "req-1",
      "req-2",
    ]);
  });

  test("breaks a tie of the time by the ID", () => {
    const requests = repository();
    requests.add(request("req-b"));
    requests.add(
      request("req-a", { workItemId: "item-b", originRunId: "run-of-item-b" }),
    );

    expect(requests.listQueued().map((queued) => queued.id)).toEqual([
      "req-a",
      "req-b",
    ]);
  });

  test("leaves out a request that started a run and a request that was withdrawn", () => {
    const requests = repository();
    requests.add(request("started"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'started'`)
      .run();
    requests.add(
      request("withdrawn", {
        workItemId: "item-b",
        originRunId: "run-of-item-b",
      }),
    );
    db.update(changeRequests)
      .set({ withdrawnAt: LATER })
      .where(sql`id = 'withdrawn'`)
      .run();
    requests.add(request("queued", { requestedAt: LATER }));

    expect(requests.listQueued().map((queued) => queued.id)).toEqual([
      "queued",
    ]);
  });
});

describe("listStartedByWorkItem", () => {
  test("lists the requests of the item that started a run, newest first", () => {
    const requests = repository();
    requests.add(request("old"));
    db.update(changeRequests)
      .set({ runId: "run-of-item-a" })
      .where(sql`id = 'old'`)
      .run();
    requests.add(request("new", { requestedAt: LATER }));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'new'`)
      .run();
    requests.add(request("queued", { requestedAt: LATER }));

    expect(
      requests.listStartedByWorkItem("item-a").map((started) => started.id),
    ).toEqual(["new", "old"]);
  });

  test("breaks a tie of the time by the larger ID first", () => {
    const requests = repository();
    requests.add(request("req-a"));
    db.update(changeRequests)
      .set({ runId: "run-of-item-a" })
      .where(sql`id = 'req-a'`)
      .run();
    requests.add(request("req-b"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'req-b'`)
      .run();

    expect(
      requests.listStartedByWorkItem("item-a").map((started) => started.id),
    ).toEqual(["req-b", "req-a"]);
  });

  test("includes a request that was withdrawn after it started a run", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests)
      .set({ runId: "run-revision", withdrawnAt: LATER })
      .run();

    expect(requests.listStartedByWorkItem("item-a")).toHaveLength(1);
  });

  test("leaves out the requests of other items", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        workItemId: "item-b",
        originRunId: "run-of-item-b",
      }),
    );
    db.update(changeRequests).set({ runId: "run-of-item-b" }).run();

    expect(requests.listStartedByWorkItem("item-a")).toEqual([]);
  });

  test("stops on a row with an entry kind that the domain does not know", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests).set({ runId: "run-revision" }).run();
    db.update(changeRequestEntries).set({ kind: "agent" }).run();

    expect(() => requests.listStartedByWorkItem("item-a")).toThrow(
      "Invalid change request entry row entry-of-req-1: kind invalid_value",
    );
  });
});

describe("recordReplies", () => {
  function startedRequest() {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          { id: "entry-1", kind: "screen", body: "First." },
          { id: "entry-2", kind: "screen", body: "Second." },
        ],
      }),
    );
    db.update(changeRequests).set({ runId: "run-revision" }).run();
    return requests;
  }

  test("reads back the reply of each entry", () => {
    const requests = startedRequest();

    requests.recordReplies(
      [
        { entryId: "entry-1", kind: "fix", body: "Renamed it." },
        { entryId: "entry-2", kind: "decline", body: "Out of scope." },
      ],
      LATER,
    );

    expect(
      requests.findByRunId("run-revision")?.entries.map((entry) => entry.reply),
    ).toEqual([
      { kind: "fix", body: "Renamed it.", repliedAt: LATER },
      { kind: "decline", body: "Out of scope.", repliedAt: LATER },
    ]);
  });

  test("reads an entry without a reply as null", () => {
    const requests = startedRequest();

    requests.recordReplies(
      [{ entryId: "entry-1", kind: "answer", body: "Because." }],
      LATER,
    );

    expect(
      requests
        .findByRunId("run-revision")
        ?.entries.map((entry) => entry.reply?.kind ?? null),
    ).toEqual(["answer", null]);
  });

  test("replaces a reply that is already there", () => {
    const requests = startedRequest();
    requests.recordReplies(
      [{ entryId: "entry-1", kind: "fix", body: "Old." }],
      REQUESTED_AT,
    );

    requests.recordReplies(
      [{ entryId: "entry-1", kind: "answer", body: "New." }],
      LATER,
    );

    expect(requests.findByRunId("run-revision")?.entries[0]?.reply).toEqual({
      kind: "answer",
      body: "New.",
      repliedAt: LATER,
    });
  });

  test("writes none of the replies when one of them cannot be written", () => {
    const requests = startedRequest();
    db.run(
      sql`CREATE TRIGGER refuse_second BEFORE UPDATE ON change_request_entries WHEN NEW.id = 'entry-2' BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    try {
      requests.recordReplies(
        [
          { entryId: "entry-1", kind: "fix", body: "First." },
          { entryId: "entry-2", kind: "fix", body: "Second." },
        ],
        LATER,
      );
    } catch {
      // 2件目で止まることが、この試験の前提。
    }

    expect(requests.findByRunId("run-revision")?.entries[0]?.reply).toBeNull();
  });

  test("stops on a row with a reply kind that the domain does not know", () => {
    const requests = startedRequest();
    db.update(changeRequestEntries)
      .set({ replyKind: "propose", replyBody: "x", repliedAt: LATER })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(() => requests.findByRunId("run-revision")).toThrow(
      "Invalid change request entry row entry-1: replyKind invalid_value",
    );
  });

  test("stops on a row that has only some of the reply columns", () => {
    const requests = startedRequest();
    db.update(changeRequestEntries)
      .set({ replyKind: "fix" })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(() => requests.findByRunId("run-revision")).toThrow(
      "Invalid change request entry row entry-1: reply incomplete",
    );
  });
});
