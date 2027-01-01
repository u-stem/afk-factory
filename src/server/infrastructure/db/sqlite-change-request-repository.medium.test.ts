import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import {
  AUTO_CONFLICT_ENTRY_BODY,
  CONFLICT_ENTRY_BODY,
  type FindingEntryOrigin,
  type GithubEntryOrigin,
} from "@/server/domain/change-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  changeRequestEntries,
  changeRequests,
} from "@/server/infrastructure/db/schema";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCiRepairStore } from "@/server/infrastructure/db/sqlite-ci-repair-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const REQUESTED_AT = new Date("2026-12-02T00:00:00.000Z");
const LATER = new Date("2026-12-03T00:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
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
  runs.add({
    extensionRepository: null,
    extensionSha: null,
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
    entries: [
      {
        id: `entry-of-${id}`,
        kind: "screen",
        github: null,
        body: "Fix the title.",
      },
    ],
    requestedAt: REQUESTED_AT,
    ...overrides,
  };
}

function repository() {
  return createSqliteChangeRequestRepository(db);
}

// GitHub のコメントの出どころ。位置は、レビューのコメントだけが持つので、既定では持たない。
function githubOrigin(
  nodeId: string,
  overrides: Partial<GithubEntryOrigin> = {},
): GithubEntryOrigin {
  return {
    nodeId,
    databaseId: 1001,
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
    ...overrides,
  };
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
          github: null,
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
          { id: "z-first", kind: "screen", github: null, body: "First." },
          {
            id: "a-second",
            kind: "issue_comment",
            github: githubOrigin("IC_second"),
            body: "Second.",
          },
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
          { id: "entry-1", kind: "screen", github: null, body: "First." },
          { id: "entry-2", kind: "screen", github: null, body: "Second." },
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
            { id: "entry-1", kind: "screen", github: null, body: "First." },
            { id: "entry-1", kind: "screen", github: null, body: "Same ID." },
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

describe("convertQueuedAutoEntries", () => {
  const ASKED = { kind: "conflict", body: CONFLICT_ENTRY_BODY } as const;

  function queuedAuto(requests = repository()) {
    requests.add(
      request("auto", {
        entries: [
          {
            id: "entry-auto",
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );
    return requests;
  }

  test("turns the automatic entry of the queued request into the entry of a human", () => {
    const requests = queuedAuto();

    requests.convertQueuedAutoEntries("item-a", ASKED, []);

    expect(
      requests
        .findQueued("item-a")
        ?.entries.map(({ id, kind, body }) => ({ id, kind, body })),
    ).toEqual([
      { id: "entry-auto", kind: "conflict", body: CONFLICT_ENTRY_BODY },
    ]);
  });

  test("answers true when it turned an entry", () => {
    expect(queuedAuto().convertQueuedAutoEntries("item-a", ASKED, [])).toBe(
      true,
    );
  });

  test("leaves the other entries and the order as they are", () => {
    const requests = queuedAuto();
    requests.appendToQueued(
      "item-a",
      [{ id: "typed", kind: "screen", github: null, body: "More." }],
      50,
    );

    requests.convertQueuedAutoEntries("item-a", ASKED, []);

    expect(
      requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ).toEqual(["conflict", "screen"]);
  });

  test("answers false and changes nothing when the queued request has no automatic entry", () => {
    const requests = repository();
    requests.add(request("typed"));

    expect([
      requests.convertQueuedAutoEntries("item-a", ASKED, []),
      requests.findQueued("item-a")?.entries[0]?.kind,
    ]).toEqual([false, "screen"]);
  });

  test("answers false when nothing is queued", () => {
    expect(repository().convertQueuedAutoEntries("item-a", ASKED, [])).toBe(
      false,
    );
  });

  test("does not touch a request that started a run", () => {
    const requests = queuedAuto();
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'auto'`)
      .run();

    expect([
      requests.convertQueuedAutoEntries("item-a", ASKED, []),
      db.values(sql`SELECT kind FROM change_request_entries`),
    ]).toEqual([false, [["auto_conflict"]]]);
  });

  function queuedDelegatedConflict() {
    const requests = repository();
    requests.add(
      request("delegated", {
        entries: [
          {
            id: "entry-delegated",
            kind: "delegated_conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );
    return requests;
  }

  test("turns a delegated conflict entry into the entry of a human", () => {
    const requests = queuedDelegatedConflict();

    requests.convertQueuedAutoEntries("item-a", ASKED, []);

    expect(
      requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ).toEqual(["conflict"]);
  });

  test("leaves a delegated conflict entry when it is asked over MCP", () => {
    expect(
      queuedDelegatedConflict().convertQueuedAutoEntries(
        "item-a",
        { kind: "delegated_conflict", body: CONFLICT_ENTRY_BODY },
        [],
      ),
    ).toBe(false);
  });

  test("turns the automatic entry into a delegated one over MCP", () => {
    const requests = queuedAuto();

    requests.convertQueuedAutoEntries(
      "item-a",
      { kind: "delegated_conflict", body: CONFLICT_ENTRY_BODY },
      [],
    );

    expect(
      requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ).toEqual(["delegated_conflict"]);
  });

  test("does not touch a withdrawn request", () => {
    const requests = queuedAuto();
    requests.withdrawQueued("item-a", LATER);

    expect(requests.convertQueuedAutoEntries("item-a", ASKED, [])).toBe(false);
  });

  test("does not touch the request of another item", () => {
    const requests = queuedAuto();

    expect(requests.convertQueuedAutoEntries("item-b", ASKED, [])).toBe(false);
  });

  describe("with carried entries", () => {
    const CARRIED = [
      {
        id: "carried-1",
        kind: "issue_comment",
        github: githubOrigin("IC_1"),
        body: "Rename it.",
      },
      {
        id: "carried-2",
        kind: "issue_comment",
        github: githubOrigin("IC_2"),
        body: "Add a test.",
      },
    ] as const;

    test("puts them before the converted entry, in the order given", () => {
      const requests = queuedAuto();

      requests.convertQueuedAutoEntries("item-a", ASKED, CARRIED);

      expect(
        requests.findQueued("item-a")?.entries.map((entry) => entry.id),
      ).toEqual(["carried-1", "carried-2", "entry-auto"]);
    });

    test("keeps the github origin of the carried entries and gives them no reply", () => {
      const requests = queuedAuto();

      requests.convertQueuedAutoEntries("item-a", ASKED, CARRIED);

      expect(
        requests
          .findQueued("item-a")
          ?.entries.slice(0, 2)
          .map(({ github, reply }) => ({ github, reply })),
      ).toEqual([
        { github: githubOrigin("IC_1"), reply: null },
        { github: githubOrigin("IC_2"), reply: null },
      ]);
    });

    test("keeps the entries that were queued after the automatic one, behind the converted entry", () => {
      const requests = queuedAuto();
      requests.appendToQueued(
        "item-a",
        [{ id: "typed", kind: "screen", github: null, body: "More." }],
        50,
      );

      requests.convertQueuedAutoEntries("item-a", ASKED, CARRIED);

      expect(
        requests.findQueued("item-a")?.entries.map((entry) => entry.id),
      ).toEqual(["carried-1", "carried-2", "entry-auto", "typed"]);
    });

    test("adds nothing when the queued request has no automatic entry", () => {
      const requests = repository();
      requests.add(request("typed"));

      requests.convertQueuedAutoEntries("item-a", ASKED, CARRIED);

      expect(
        requests.findQueued("item-a")?.entries.map((entry) => entry.id),
      ).toEqual(["entry-of-typed"]);
    });

    test("adds nothing when nothing is queued", () => {
      const requests = repository();

      requests.convertQueuedAutoEntries("item-a", ASKED, CARRIED);

      expect(db.values(sql`SELECT id FROM change_request_entries`)).toEqual([]);
    });
  });
});

describe("lastAutomaticAttempt", () => {
  function auto(id: string, overrides: Partial<NewChangeRequest> = {}) {
    return request(id, {
      entries: [
        {
          id: `entry-of-${id}`,
          kind: "auto_conflict",
          github: null,
          body: AUTO_CONFLICT_ENTRY_BODY,
        },
      ],
      ...overrides,
    });
  }

  // 実行を足して、依頼がその実行を始めたことにする。
  function start(requestId: string, runId: string, attempt: number) {
    const runs = createSqliteRunRepository(db);
    // `run-revision` は、どのテストにもある。
    if (runs.findById(runId) === undefined) {
      runs.add({
        extensionRepository: null,
        extensionSha: null,
        id: runId,
        workItemId: "item-a",
        attempt,
        repository: "acme/web",
        branch: "feature/afk-item-a",
        startedAt: CREATED_AT,
      });
    }
    db.update(changeRequests)
      .set({ runId })
      .where(sql`id = ${requestId}`)
      .run();
  }

  function attemptOf(requests = repository()) {
    return requests.lastAutomaticAttempt("run-of-item-a");
  }

  test("finds nothing when no automatic request started or was withdrawn", () => {
    expect(attemptOf()).toBeUndefined();
  });

  test("answers the run that the request started, with the time of the request", () => {
    const requests = repository();
    requests.add(auto("auto"));
    start("auto", "run-revision", 2);

    expect(attemptOf(requests)).toEqual({
      runId: "run-revision",
      requestedAt: REQUESTED_AT,
    });
  });

  test("answers the newest of the started requests", () => {
    const requests = repository();
    requests.add(auto("old"));
    start("old", "run-revision", 2);
    requests.add(auto("new", { requestedAt: LATER }));
    start("new", "run-newer", 3);

    expect(attemptOf(requests)?.runId).toBe("run-newer");
  });

  test("skips a newer request that holds no automatic entry", () => {
    const requests = repository();
    requests.add(auto("auto"));
    start("auto", "run-revision", 2);
    requests.add(request("typed", { requestedAt: LATER }));
    start("typed", "run-newer", 3);

    expect(attemptOf(requests)?.runId).toBe("run-revision");
  });

  test("finds a started request that holds the automatic entry next to other entries", () => {
    const requests = repository();
    requests.add(auto("mixed"));
    requests.appendToQueued(
      "item-a",
      [{ id: "more", kind: "screen", github: null, body: "More." }],
      50,
    );
    start("mixed", "run-revision", 2);

    expect(attemptOf(requests)?.runId).toBe("run-revision");
  });

  test("does not take a request that is still queued", () => {
    const requests = repository();
    requests.add(auto("queued"));

    expect(attemptOf(requests)).toBeUndefined();
  });

  test("takes a request that was withdrawn after it started a run", () => {
    const requests = repository();
    requests.add(auto("auto"));
    start("auto", "run-revision", 2);
    db.update(changeRequests)
      .set({ withdrawnAt: LATER })
      .where(sql`id = 'auto'`)
      .run();

    expect(attemptOf(requests)?.runId).toBe("run-revision");
  });

  describe("a request that a person withdrew before it started", () => {
    test("answers it without a run, with the time of the request", () => {
      const requests = repository();
      requests.add(auto("auto"));
      requests.withdrawQueued("item-a", LATER);

      expect(attemptOf(requests)).toEqual({
        runId: null,
        requestedAt: REQUESTED_AT,
      });
    });

    test("is decided by the later request when a started one is older", () => {
      const requests = repository();
      requests.add(auto("old"));
      start("old", "run-revision", 2);
      requests.add(auto("new", { requestedAt: LATER }));
      requests.withdrawQueued("item-a", LATER);

      expect(attemptOf(requests)).toEqual({ runId: null, requestedAt: LATER });
    });

    test("is decided by the later request when a withdrawn one is older", () => {
      const requests = repository();
      requests.add(auto("old"));
      requests.withdrawQueued("item-a", REQUESTED_AT);
      requests.add(auto("new", { requestedAt: LATER }));
      start("new", "run-revision", 2);

      expect(attemptOf(requests)?.runId).toBe("run-revision");
    });

    // 取り下げるのは、頼まないという意思である。人が頼んだ中身を足した依頼も、人が頼んだ衝突の解消の依頼も、同じに扱う。
    test("takes a withdrawn request that also holds an entry that a human typed", () => {
      const requests = repository();
      requests.add(auto("mixed"));
      requests.appendToQueued(
        "item-a",
        [{ id: "more", kind: "screen", github: null, body: "More." }],
        50,
      );
      requests.withdrawQueued("item-a", LATER);

      expect(attemptOf(requests)).toEqual({
        runId: null,
        requestedAt: REQUESTED_AT,
      });
    });

    test("takes a withdrawn request that a human upgraded with the entry that asks to resolve the conflict", () => {
      const requests = repository();
      requests.add(auto("mixed"));
      requests.appendToQueued(
        "item-a",
        [
          {
            id: "asked",
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          },
        ],
        50,
      );
      requests.withdrawQueued("item-a", LATER);

      expect(attemptOf(requests)?.runId).toBeNull();
    });

    test("takes a withdrawn request that only a human asked to resolve the conflict", () => {
      const requests = repository();
      requests.add(
        request("asked", {
          entries: [
            {
              id: "entry-of-asked",
              kind: "conflict",
              github: null,
              body: CONFLICT_ENTRY_BODY,
            },
          ],
        }),
      );
      requests.withdrawQueued("item-a", LATER);

      expect(attemptOf(requests)?.runId).toBeNull();
    });

    test("does not take a request that a human asked to resolve the conflict and that started a run, even when it was withdrawn afterwards", () => {
      const requests = repository();
      requests.add(
        request("asked", {
          entries: [
            {
              id: "entry-of-asked",
              kind: "conflict",
              github: null,
              body: CONFLICT_ENTRY_BODY,
            },
          ],
        }),
      );
      start("asked", "run-revision", 2);
      db.update(changeRequests)
        .set({ withdrawnAt: LATER })
        .where(sql`id = 'asked'`)
        .run();

      expect(attemptOf(requests)).toBeUndefined();
    });

    test("does not take a withdrawn request that does not ask to resolve the conflict", () => {
      const requests = repository();
      requests.add(request("typed"));
      requests.withdrawQueued("item-a", LATER);

      expect(attemptOf(requests)).toBeUndefined();
    });
  });

  test("does not take a request of another pull request", () => {
    const requests = repository();
    requests.add(
      auto("other", { workItemId: "item-b", originRunId: "run-of-item-b" }),
    );
    requests.withdrawQueued("item-b", LATER);

    expect(attemptOf(requests)).toBeUndefined();
  });

  test("does not take a request of the other conflict kind", () => {
    const requests = repository();
    requests.add(
      request("human", {
        entries: [
          {
            id: "entry-of-human",
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );
    start("human", "run-revision", 2);

    expect(attemptOf(requests)).toBeUndefined();
  });
});

describe("listMarksByPullRequest", () => {
  function githubOnly(id: string, overrides: Partial<NewChangeRequest> = {}) {
    return request(id, {
      entries: [
        {
          id: `entry-of-${id}`,
          kind: "issue_comment",
          github: githubOrigin(`IC_${id}`),
          body: "Look.",
        },
      ],
      ...overrides,
    });
  }

  test("lists every request of the pull request, newest first", () => {
    const requests = repository();
    requests.add(request("old"));
    db.update(changeRequests)
      .set({ runId: "run-of-item-a" })
      .where(sql`id = 'old'`)
      .run();
    requests.add(request("new", { requestedAt: LATER }));

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map((mark) => mark.id),
    ).toEqual(["new", "old"]);
  });

  test("tells the run that a request started and whether it was withdrawn", () => {
    const requests = repository();
    requests.add(request("started"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'started'`)
      .run();
    requests.add(request("withdrawn", { requestedAt: LATER }));
    requests.withdrawQueued("item-a", LATER);

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map(({ id, runId, withdrawn }) => ({ id, runId, withdrawn })),
    ).toEqual([
      { id: "withdrawn", runId: null, withdrawn: true },
      { id: "started", runId: "run-revision", withdrawn: false },
    ]);
  });

  test("tells whether a request holds an entry that was typed", () => {
    const requests = repository();
    requests.add(request("typed"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'typed'`)
      .run();
    requests.add(githubOnly("comments", { requestedAt: LATER }));

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map(({ id, hasHumanEntry }) => ({ id, hasHumanEntry })),
    ).toEqual([
      { id: "comments", hasHumanEntry: false },
      { id: "typed", hasHumanEntry: true },
    ]);
  });

  test("tells a request that holds a conflict entry as asked by a human", () => {
    const requests = repository();
    requests.add(
      request("conflict", {
        entries: [
          {
            id: "entry-of-conflict",
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map((mark) => mark.hasHumanEntry),
    ).toEqual([true]);
  });

  test("tells a request that holds only an auto_conflict entry as not asked by a human", () => {
    const requests = repository();
    requests.add(
      request("auto", {
        entries: [
          {
            id: "entry-of-auto",
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map((mark) => mark.hasHumanEntry),
    ).toEqual([false]);
  });

  describe("whether a request holds only entries that the factory queued", () => {
    const AUTO_ENTRY = {
      id: "entry-of-auto",
      kind: "auto_conflict",
      github: null,
      body: AUTO_CONFLICT_ENTRY_BODY,
    } as const;

    test("tells a request of an auto_conflict entry alone", () => {
      const requests = repository();
      requests.add(request("auto", { entries: [AUTO_ENTRY] }));

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.skippedForCarryOver),
      ).toEqual([true]);
    });

    test("does not tell a request that holds a comment next to it", () => {
      const requests = repository();
      requests.add(request("auto", { entries: [AUTO_ENTRY] }));
      requests.appendToQueued(
        "item-a",
        [
          {
            id: "comment",
            kind: "issue_comment",
            github: githubOrigin("IC_comment"),
            body: "Look.",
          },
        ],
        50,
      );

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.skippedForCarryOver),
      ).toEqual([false]);
    });

    test("does not tell a request that a human upgraded", () => {
      const requests = repository();
      requests.add(request("auto", { entries: [AUTO_ENTRY] }));
      requests.convertQueuedAutoEntries(
        "item-a",
        { kind: "conflict", body: CONFLICT_ENTRY_BODY },
        [],
      );

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.skippedForCarryOver),
      ).toEqual([false]);
    });

    test("does not tell a request of comments or of typed entries", () => {
      const requests = repository();
      requests.add(request("typed"));
      db.update(changeRequests)
        .set({ runId: "run-revision" })
        .where(sql`id = 'typed'`)
        .run();
      requests.add(githubOnly("comments", { requestedAt: LATER }));

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.skippedForCarryOver),
      ).toEqual([false, false]);
    });
  });

  test("tells a request that holds both kinds of entries as typed", () => {
    const requests = repository();
    requests.add(githubOnly("mixed"));
    requests.appendToQueued(
      "item-a",
      [{ id: "later", kind: "screen", github: null, body: "More." }],
      50,
    );

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map((mark) => mark.hasHumanEntry),
    ).toEqual([true]);
  });

  test("breaks a tie of the time by the larger ID first", () => {
    const requests = repository();
    requests.add(request("req-a"));
    db.update(changeRequests)
      .set({ runId: "run-of-item-a" })
      .where(sql`id = 'req-a'`)
      .run();
    requests.add(request("req-b"));

    expect(
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map((mark) => mark.id),
    ).toEqual(["req-b", "req-a"]);
  });

  test("leaves out the requests of another pull request of the item", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(requests.listMarksByPullRequest("item-a", "run-revision")).toEqual(
      [],
    );
  });

  test("leaves out the requests of other items", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        workItemId: "item-b",
        originRunId: "run-of-item-b",
      }),
    );

    expect(requests.listMarksByPullRequest("item-a", "run-of-item-b")).toEqual(
      [],
    );
  });
});

describe("recordReplies", () => {
  function startedRequest() {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          { id: "entry-1", kind: "screen", github: null, body: "First." },
          { id: "entry-2", kind: "screen", github: null, body: "Second." },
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

  test("reads a cleared reply as null, and keeps the others", () => {
    const requests = startedRequest();
    requests.recordReplies(
      [
        { entryId: "entry-1", kind: "answer", body: "Gone." },
        { entryId: "entry-2", kind: "answer", body: "Because." },
      ],
      LATER,
    );

    requests.clearReplies(["entry-1"]);

    expect(
      requests.findByRunId("run-revision")?.entries.map((entry) => entry.reply),
    ).toEqual([null, { kind: "answer", body: "Because.", repliedAt: LATER }]);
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
  test("reads back the origin of a review comment", () => {
    const requests = repository();
    const github = githubOrigin("PRRC_1", {
      databaseId: 77,
      threadNodeId: "PRRT_1",
      path: "src/a.ts",
      line: 12,
      originalLine: 10,
      startLine: 9,
      diffHunk: "@@ -1 +1 @@\n-a\n+b",
      commitOid: "abc123",
      outdated: true,
      inForeignThread: false,
      commentedAt: LATER,
    });
    requests.add(
      request("req-1", {
        entries: [
          { id: "entry-1", kind: "review_comment", github, body: "Rename." },
        ],
      }),
    );

    expect(requests.findQueued("item-a")?.entries[0]?.github).toEqual(github);
  });

  test("reads back that a review comment replies in a thread that someone else wrote in", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "review_comment",
            github: githubOrigin("PRRC_1", { inForeignThread: true }),
            body: "OK.",
          },
        ],
      }),
    );

    expect(
      requests.findQueued("item-a")?.entries[0]?.github?.inForeignThread,
    ).toBe(true);
  });

  test("stops on a screen row that has GitHub columns", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequestEntries)
      .set({ githubNodeId: "IC_1" })
      .where(sql`id = 'entry-of-req-1'`)
      .run();

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row entry-of-req-1: github columns on a screen entry",
    );
  });

  test("reads back a conflict entry without GitHub columns", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );

    expect(requests.findQueued("item-a")?.entries).toEqual([
      {
        id: "entry-1",
        kind: "conflict",
        github: null,
        body: CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ]);
  });

  test("stops on a conflict row that has GitHub columns", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "conflict",
            github: null,
            body: CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );
    db.update(changeRequestEntries)
      .set({ githubNodeId: "IC_1" })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row entry-1: github columns on a conflict entry",
    );
  });

  test("reads back an auto_conflict entry without GitHub columns", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );

    expect(requests.findQueued("item-a")?.entries).toEqual([
      {
        id: "entry-1",
        kind: "auto_conflict",
        github: null,
        body: AUTO_CONFLICT_ENTRY_BODY,
        reply: null,
      },
    ]);
  });

  test("stops on an auto_conflict row that has GitHub columns", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );
    db.update(changeRequestEntries)
      .set({ githubNodeId: "IC_1" })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row entry-1: github columns on a auto_conflict entry",
    );
  });

  test("stops on a GitHub row that lacks the integer ID", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "issue_comment",
            github: githubOrigin("IC_1"),
            body: "Hello.",
          },
        ],
      }),
    );
    db.update(changeRequestEntries)
      .set({ githubDatabaseId: null })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row entry-1: github columns incomplete",
    );
  });

  test("appends entries after the last one of the queued request", () => {
    const requests = repository();
    requests.add(request("req-1"));

    requests.appendToQueued(
      "item-a",
      [
        { id: "entry-2", kind: "screen", github: null, body: "Also this." },
        { id: "entry-3", kind: "screen", github: null, body: "And this." },
      ],
      50,
    );

    expect(
      db.values(
        sql`SELECT id, position FROM change_request_entries ORDER BY position`,
      ),
    ).toEqual([
      ["entry-of-req-1", 0],
      ["entry-2", 1],
      ["entry-3", 2],
    ]);
  });

  test("reports that it appended to the queued request", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(
      requests.appendToQueued(
        "item-a",
        [{ id: "entry-2", kind: "screen", github: null, body: "Also this." }],
        50,
      ),
    ).toBe("appended");
  });

  test("appends nothing when the item has no queued request", () => {
    const requests = repository();

    expect(
      requests.appendToQueued(
        "item-a",
        [{ id: "entry-2", kind: "screen", github: null, body: "Also this." }],
        50,
      ),
    ).toBe("none");
  });

  test("does not append to a request that started a run", () => {
    const requests = repository();
    requests.add(request("req-1"));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'req-1'`)
      .run();

    expect(
      requests.appendToQueued(
        "item-a",
        [{ id: "entry-2", kind: "screen", github: null, body: "Late." }],
        50,
      ),
    ).toBe("none");
  });

  test("does not append to a withdrawn request", () => {
    const requests = repository();
    requests.add(request("req-1"));
    requests.withdrawQueued("item-a", LATER);

    expect(
      requests.appendToQueued(
        "item-a",
        [{ id: "entry-2", kind: "screen", github: null, body: "Late." }],
        50,
      ),
    ).toBe("none");
  });

  test("appends nothing when it is given no entries", () => {
    const requests = repository();
    requests.add(request("req-1"));

    expect(requests.appendToQueued("item-a", [], 50)).toBe("none");
  });

  describe("the cap of the entries of a request", () => {
    function full(requests: ReturnType<typeof repository>, count: number) {
      requests.add(
        request("req-1", {
          entries: Array.from({ length: count }, (_, index) => ({
            id: `e-${index}`,
            kind: "screen" as const,
            github: null,
            body: `Entry ${index}.`,
          })),
        }),
      );
    }
    const MORE = [
      { id: "more", kind: "screen", github: null, body: "More." },
    ] as const;

    test("refuses an entry when the request already holds the cap", () => {
      const requests = repository();
      full(requests, 3);

      expect(requests.appendToQueued("item-a", MORE, 3)).toBe("full");
    });

    test("writes nothing when it refuses", () => {
      const requests = repository();
      full(requests, 3);
      requests.appendToQueued("item-a", MORE, 3);

      expect(requests.findQueued("item-a")?.entries).toHaveLength(3);
    });

    test("appends the entry that reaches the cap", () => {
      const requests = repository();
      full(requests, 2);

      expect(requests.appendToQueued("item-a", MORE, 3)).toBe("appended");
    });

    test("refuses entries that would go over the cap together", () => {
      const requests = repository();
      full(requests, 2);

      expect(
        requests.appendToQueued(
          "item-a",
          [...MORE, { id: "more-2", kind: "screen", github: null, body: "2." }],
          3,
        ),
      ).toBe("full");
    });
  });
  test("reads a missing outdated flag of a GitHub entry as not outdated", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "issue_comment",
            github: githubOrigin("IC_1"),
            body: "Hello.",
          },
        ],
      }),
    );
    db.update(changeRequestEntries)
      .set({ outdated: null })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(requests.findQueued("item-a")?.entries[0]?.github?.outdated).toBe(
      false,
    );
  });
});

describe("a missing flag of a thread", () => {
  test("is read as a thread that no one else wrote in", () => {
    const requests = repository();
    requests.add(
      request("req-1", {
        entries: [
          {
            id: "entry-1",
            kind: "issue_comment",
            github: githubOrigin("IC_1"),
            body: "Hello.",
          },
        ],
      }),
    );
    db.update(changeRequestEntries)
      .set({ inForeignThread: null })
      .where(sql`id = 'entry-1'`)
      .run();

    expect(
      requests.findQueued("item-a")?.entries[0]?.github?.inForeignThread,
    ).toBe(false);
  });
});

describe("review findings", () => {
  function findingEntry(
    id: string,
    overrides: Partial<FindingEntryOrigin> = {},
  ): NewChangeRequest["entries"][number] {
    return {
      id,
      kind: "review_finding",
      github: null,
      body: `Body of ${id}.`,
      finding: {
        reviewRunId: "run-revision",
        index: 0,
        reviewedHeadSha: "a".repeat(40),
        label: "imo",
        depth: null,
        path: "src/a.ts",
        line: 12,
        title: `Title of ${id}`,
        ...overrides,
      },
    };
  }

  test("reads back where an entry came from", () => {
    const requests = repository();
    requests.add(request("req", { entries: [findingEntry("f1")] }));

    expect(requests.findQueued("item-a")?.entries[0]?.finding).toEqual({
      reviewRunId: "run-revision",
      index: 0,
      reviewedHeadSha: "a".repeat(40),
      label: "imo",
      depth: null,
      path: "src/a.ts",
      line: 12,
      title: "Title of f1",
    });
  });

  test("reads back a finding of the whole pull request without a place", () => {
    const requests = repository();
    requests.add(
      request("req", {
        entries: [findingEntry("f1", { path: null, line: null })],
      }),
    );

    expect(requests.findQueued("item-a")?.entries[0]?.finding).toMatchObject({
      path: null,
      line: null,
    });
  });

  test("gives an entry that is not a finding no origin of a finding", () => {
    const requests = repository();
    requests.add(request("req"));

    expect(requests.findQueued("item-a")?.entries[0]).not.toHaveProperty(
      "finding",
    );
  });

  test("writes the origin of an entry that is appended", () => {
    const requests = repository();
    requests.add(request("req"));
    requests.appendToQueued("item-a", [findingEntry("f1")], 50);

    expect(
      requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ).toEqual(["screen", "review_finding"]);
  });

  test("reads back the origin of the entries of a started request", () => {
    const requests = repository();
    requests.add(request("req", { entries: [findingEntry("f1")] }));
    db.update(changeRequests)
      .set({ runId: "run-revision" })
      .where(sql`id = 'req'`)
      .run();

    expect(
      requests
        .listStartedByWorkItem("item-a")
        .flatMap((started) =>
          started.entries.map((entry) => entry.finding?.title),
        ),
    ).toEqual(["Title of f1"]);
  });

  test("throws when an entry of the kind of a finding has no origin", () => {
    const requests = repository();

    expect(() =>
      requests.add(
        request("req", {
          entries: [
            { id: "f1", kind: "review_finding", github: null, body: "x" },
          ],
        }),
      ),
    ).toThrow("Change request entry f1 is a review finding without its origin");
  });

  test("throws when a row of the kind of a finding has no origin", () => {
    const requests = repository();
    requests.add(request("req"));
    db.run(
      sql`UPDATE change_request_entries SET kind = 'review_finding' WHERE id = 'entry-of-req'`,
    );

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row entry-of-req: finding origin missing",
    );
  });

  test("throws when an entry that is not a finding has an origin of a finding", () => {
    const requests = repository();
    requests.add(request("req", { entries: [findingEntry("f1")] }));
    db.run(
      sql`UPDATE change_request_entries SET kind = 'screen' WHERE id = 'f1'`,
    );

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row f1: finding origin on a screen entry",
    );
  });

  test("throws when the label of a finding is not known", () => {
    const requests = repository();
    requests.add(request("req", { entries: [findingEntry("f1")] }));
    db.run(
      sql`UPDATE review_finding_handoffs SET label = 'blocker' WHERE entry_id = 'f1'`,
    );

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row f1: label invalid_value",
    );
  });

  test("throws when the depth of a finding is not known", () => {
    const requests = repository();
    requests.add(request("req", { entries: [findingEntry("f1")] }));
    db.run(
      sql`UPDATE review_finding_handoffs SET depth = 'certain' WHERE entry_id = 'f1'`,
    );

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request entry row f1: depth invalid_value",
    );
  });

  test("keeps the depth of a finding", () => {
    const requests = repository();
    requests.add(
      request("req", {
        entries: [findingEntry("f1", { label: "must", depth: "guessed" })],
      }),
    );

    expect(requests.findQueued("item-a")?.entries[0]?.finding?.depth).toBe(
      "guessed",
    );
  });

  test("keeps the origin when an auto_conflict entry is turned into a conflict entry with carried findings", () => {
    const requests = repository();
    requests.add(
      request("auto", {
        entries: [
          {
            id: "entry-of-auto",
            kind: "auto_conflict",
            github: null,
            body: AUTO_CONFLICT_ENTRY_BODY,
          },
        ],
      }),
    );

    requests.convertQueuedAutoEntries(
      "item-a",
      { kind: "conflict", body: CONFLICT_ENTRY_BODY },
      [findingEntry("carried")],
    );

    expect(
      requests
        .findQueued("item-a")
        ?.entries.map((entry) => entry.finding?.title),
    ).toEqual(["Title of carried", undefined]);
  });

  describe("the marks of a request of findings only", () => {
    test("does not count toward the streak and does not reset it", () => {
      const requests = repository();
      requests.add(request("req", { entries: [findingEntry("f1")] }));

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map(({ hasHumanEntry, countsTowardStreak }) => ({
            hasHumanEntry,
            countsTowardStreak,
          })),
      ).toEqual([{ hasHumanEntry: false, countsTowardStreak: false }]);
    });

    test("is not passed over by a carry-over, because its findings are carried", () => {
      const requests = repository();
      requests.add(request("req", { entries: [findingEntry("f1")] }));

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.skippedForCarryOver),
      ).toEqual([false]);
    });

    test("counts toward the streak once a comment is next to the findings", () => {
      const requests = repository();
      requests.add(request("req", { entries: [findingEntry("f1")] }));
      requests.appendToQueued(
        "item-a",
        [
          {
            id: "comment",
            kind: "issue_comment",
            github: githubOrigin("IC_comment"),
            body: "Look.",
          },
        ],
        50,
      );

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map(({ countsTowardStreak, skippedForCarryOver }) => ({
            countsTowardStreak,
            skippedForCarryOver,
          })),
      ).toEqual([{ countsTowardStreak: true, skippedForCarryOver: false }]);
    });

    test("resets the streak once a typed entry is next to the findings", () => {
      const requests = repository();
      requests.add(request("req", { entries: [findingEntry("f1")] }));
      requests.appendToQueued(
        "item-a",
        [{ id: "typed", kind: "screen", github: null, body: "More." }],
        50,
      );

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.hasHumanEntry),
      ).toEqual([true]);
    });

    test("counts an auto_conflict request toward the streak as before", () => {
      const requests = repository();
      requests.add(
        request("auto", {
          entries: [
            {
              id: "entry-of-auto",
              kind: "auto_conflict",
              github: null,
              body: AUTO_CONFLICT_ENTRY_BODY,
            },
          ],
        }),
      );

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.countsTowardStreak),
      ).toEqual([true]);
    });
  });
});

describe("a fix of the failed CI", () => {
  const HEAD = "a".repeat(40);
  const CI_ENTRY = {
    id: "entry-ci",
    kind: "auto_ci",
    github: null,
    body: "Fix the CI.",
  } as const;

  test.each([
    ["pull_request", false],
    ["base_combination", true],
  ] as const)(
    "reads back the head whose CI failed by %s",
    (cause, baseCombination) => {
      const repairs = createSqliteCiRepairStore(db);
      repairs.recordFailed({
        id: "repair-1",
        workItemId: "item-a",
        originRunId: "run-of-item-a",
        headSha: HEAD,
        at: REQUESTED_AT,
      });
      repairs.startFix("repair-1", {
        cause,
        at: REQUESTED_AT,
        request: request("req-1", { entries: [CI_ENTRY] }),
      });

      expect(repository().findQueued("item-a")?.entries).toEqual([
        expect.objectContaining({
          id: "entry-ci",
          ci: { headSha: HEAD, baseCombination },
        }),
      ]);
    },
  );

  test("has no head when the record of the failure is gone", () => {
    repository().add(request("req-1", { entries: [CI_ENTRY] }));

    expect(repository().findQueued("item-a")?.entries[0]?.ci).toBeNull();
  });

  test("is told by the marks", () => {
    const requests = repository();
    requests.add(request("req-1", { entries: [CI_ENTRY] }));
    const marks = () =>
      requests
        .listMarksByPullRequest("item-a", "run-of-item-a")
        .map((mark) => mark.hasCiEntry);
    expect(marks()).toEqual([true]);

    requests.withdrawQueued("item-a", LATER);
    requests.add(request("req-2", { requestedAt: LATER }));

    expect(marks()).toEqual([false, true]);
  });

  const COMMENT = {
    id: "entry-comment",
    kind: "issue_comment",
    github: githubOrigin("IC_comment"),
    body: "Look.",
  } as const;

  test.each([
    ["declined next to a comment", [CI_ENTRY, COMMENT], "decline", true],
    ["fixed next to a comment", [CI_ENTRY, COMMENT], "fix", false],
    ["without an answer next to a comment", [CI_ENTRY, COMMENT], null, false],
    ["declined alone", [CI_ENTRY], "decline", false],
  ] as const)(
    "tells by the marks whether it was set aside when %s",
    (_name, entries, kind, expected) => {
      const requests = repository();
      requests.add(request("req-1", { entries }));
      requests.recordReplies(
        [
          ...(kind === null
            ? []
            : [{ entryId: CI_ENTRY.id, kind, body: "Answer." }]),
          // ほかの中身の見送りは、CI の修正の見送りに数えない。
          ...(entries.length > 1
            ? [
                {
                  entryId: COMMENT.id,
                  kind: "decline" as const,
                  body: "Answer.",
                },
              ]
            : []),
        ],
        LATER,
      );

      expect(
        requests
          .listMarksByPullRequest("item-a", "run-of-item-a")
          .map((mark) => mark.ciFixDeclined),
      ).toEqual([expected]);
    },
  );
});
