import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import type { InputBrief } from "@/server/domain/input-brief";
import type { InputRequestFacts } from "@/server/domain/input-request";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { inputRequests, workItems } from "@/server/infrastructure/db/schema";
import {
  createSqliteInputRequestRepository,
  parseStoredFacts,
  stringifyFacts,
} from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const ASKED_AT = new Date("2026-12-02T00:00:00.000Z");
const ANSWERED_AT = new Date("2026-12-03T00:00:00.000Z");
const DELETED_AT = new Date("2026-12-04T00:00:00.000Z");

const FACTS: InputRequestFacts = {
  failedCheck: "test",
  fixCount: 2,
  fixLimit: 2,
  activeMs: 720_000,
  costUsd: 0.76,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
  headSha: "a".repeat(40),
  changes: {
    files: 3,
    additions: 120,
    deletions: 14,
    paths: ["src/a.ts", "src/b.ts"],
    omitted: 1,
  },
  uncommitted: { paths: ["src/c.ts"], omitted: 0 },
  reviewFlags: [{ reason: "依存の定義", paths: ["package.json"] }],
};

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  for (const id of ["item-a", "item-b", "item-c"]) {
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
    for (const attempt of [1, 2, 3]) {
      runs.add({
        extensionRepository: null,
        extensionSha: null,
        id: `run-${attempt}-of-${id}`,
        workItemId: id,
        attempt,
        repository: "acme/web",
        branch: `feature/afk-${id}`,
        startedAt: CREATED_AT,
      });
    }
  }
});

afterEach(() => {
  db.$client.close();
});

type Row = typeof inputRequests.$inferInsert;

// 止まりの行を、保存先を通さずに書く。
function insert(id: string, overrides: Partial<Row> = {}): void {
  db.insert(inputRequests)
    .values({
      id,
      workItemId: "item-a",
      runId: `run-1-of-${overrides.workItemId ?? "item-a"}`,
      failureKind: "checks_failed",
      facts: stringifyFacts(FACTS),
      agentMessage: "Which one do you want?",
      agentMessageTruncated: false,
      askedAt: ASKED_AT,
      ...overrides,
    })
    .run();
}

function setStatus(id: string, status: string): void {
  db.update(workItems).set({ status }).where(eq(workItems.id, id)).run();
}

describe("stringifyFacts and parseStoredFacts", () => {
  test("reads back the facts that were written", () => {
    expect(parseStoredFacts(stringifyFacts(FACTS))).toEqual(FACTS);
  });

  test("reads back facts that could not be read for some fields", () => {
    const facts: InputRequestFacts = {
      ...FACTS,
      failedCheck: null,
      headSha: null,
      changes: null,
      uncommitted: null,
      reviewFlags: null,
    };

    expect(parseStoredFacts(stringifyFacts(facts))).toEqual(facts);
  });

  test("reads facts that were written before the budget limit was kept, with no limit", () => {
    const { budgetUsd: _budgetUsd, ...old } = FACTS;

    expect(parseStoredFacts(JSON.stringify(old))?.budgetUsd).toBeNull();
  });

  test("reads facts that were written before the fix and the budget were noted, as not bound by money", () => {
    const {
      budgetUsd: _budgetUsd,
      fixNotStarted: _fixNotStarted,
      budgetLow: _budgetLow,
      ...old
    } = FACTS;
    const parsed = parseStoredFacts(JSON.stringify(old));

    expect([parsed?.fixNotStarted, parsed?.budgetLow]).toEqual([false, false]);
  });

  test("reads back a flag with the number of its paths that were left out", () => {
    const facts: InputRequestFacts = {
      ...FACTS,
      reviewFlags: [{ reason: "r", paths: ["a.ts"], omitted: 3 }],
    };

    expect(parseStoredFacts(stringifyFacts(facts))).toEqual(facts);
  });

  test("reads a flag from before that field, which has no such number", () => {
    const old = { ...FACTS, reviewFlags: [{ reason: "r", paths: ["a.ts"] }] };

    expect(
      parseStoredFacts(JSON.stringify(old))?.reviewFlags?.[0]?.omitted,
    ).toBeUndefined();
  });

  test("reads back the facts with no budget limit", () => {
    const facts: InputRequestFacts = { ...FACTS, budgetUsd: null };

    expect(parseStoredFacts(stringifyFacts(facts))).toEqual(facts);
  });

  test.each([
    ["text that is not JSON", "{"],
    ["a JSON of another shape", '{"failedCheck":1}'],
    ["a JSON array", "[]"],
    [
      "a JSON with an extra field",
      stringifyFacts({ ...FACTS }).replace("{", '{"extra":1,'),
    ],
  ])("gives nothing for %s", (_case, text) => {
    expect(parseStoredFacts(text)).toBeUndefined();
  });
});

describe("createSqliteInputRequestRepository", () => {
  describe("findOpen", () => {
    test("returns the stop that waits for the item", () => {
      insert("input-1");
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findOpen("item-a")).toEqual({
        id: "input-1",
        workItemId: "item-a",
        runId: "run-1-of-item-a",
        failureKind: "checks_failed",
        facts: FACTS,
        factsUnreadable: false,
        brief: null,
        agentMessage: "Which one do you want?",
        agentMessageTruncated: false,
        askedAt: ASKED_AT,
        note: null,
        answeredAt: null,
        answeredEntry: null,
        continuationRunId: null,
        closedAt: null,
      });
    });

    test("reads back the answer of the stop", () => {
      insert("input-1", { note: "Use the second.", answeredAt: ANSWERED_AT });
      const repository = createSqliteInputRequestRepository(db);

      expect([
        repository.findOpen("item-a")?.note,
        repository.findOpen("item-a")?.answeredAt,
      ]).toEqual(["Use the second.", ANSWERED_AT]);
    });

    test("returns nothing for an item without a stop", () => {
      insert("input-1", { workItemId: "item-b", runId: "run-1-of-item-b" });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findOpen("item-a")).toBeUndefined();
    });

    test("skips a stop that a continuation run started", () => {
      insert("input-1", { continuationRunId: "run-2-of-item-a" });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findOpen("item-a")).toBeUndefined();
    });

    test("skips a stop that was closed", () => {
      insert("input-1", { closedAt: ANSWERED_AT });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findOpen("item-a")).toBeUndefined();
    });

    test("returns the open stop after the stops that were over", () => {
      insert("input-1", { continuationRunId: "run-2-of-item-a" });
      insert("input-2", { runId: "run-2-of-item-a" });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findOpen("item-a")?.id).toBe("input-2");
    });
  });

  describe("recordBrief", () => {
    const BRIEF: InputBrief = {
      kind: "decide",
      headline: "A check cannot write its cache.",
      facts: ["The fix is done"],
      questions: [],
    };

    test("writes a brief that the stop gives back", () => {
      insert("input-1");
      const repository = createSqliteInputRequestRepository(db);

      repository.recordBrief("input-1", BRIEF);

      expect(repository.findOpen("item-a")?.brief).toEqual(BRIEF);
    });

    test("does not replace a brief that a person may be reading", () => {
      insert("input-1", { brief: JSON.stringify(BRIEF) });
      const repository = createSqliteInputRequestRepository(db);

      repository.recordBrief("input-1", { ...BRIEF, headline: "Another." });

      expect(repository.findOpen("item-a")?.brief).toEqual(BRIEF);
    });
  });

  describe("findByRunId and findByContinuationRunId", () => {
    test("finds the stop of the run that stopped", () => {
      insert("input-1");
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findByRunId("run-1-of-item-a")?.id).toBe("input-1");
    });

    test("finds nothing for a run that did not stop", () => {
      insert("input-1");
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findByRunId("run-2-of-item-a")).toBeUndefined();
    });

    test("finds the stop that the continuation run started from", () => {
      insert("input-1", { continuationRunId: "run-2-of-item-a" });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findByContinuationRunId("run-2-of-item-a")?.id).toBe(
        "input-1",
      );
    });

    test("finds nothing for a run that is not a continuation run", () => {
      insert("input-1", { continuationRunId: "run-2-of-item-a" });
      const repository = createSqliteInputRequestRepository(db);

      expect(
        repository.findByContinuationRunId("run-3-of-item-a"),
      ).toBeUndefined();
    });
  });

  describe("listByWorkItem", () => {
    test("lists the stops of the item from the newest, the larger ID first on a tie", () => {
      insert("input-1", {
        continuationRunId: "run-2-of-item-a",
        askedAt: new Date(1000),
      });
      insert("input-2", {
        runId: "run-2-of-item-a",
        closedAt: ANSWERED_AT,
        askedAt: new Date(2000),
      });
      insert("input-3", {
        workItemId: "item-b",
        runId: "run-1-of-item-b",
        askedAt: new Date(3000),
      });
      insert("input-4", { runId: "run-3-of-item-a", askedAt: new Date(2000) });
      const repository = createSqliteInputRequestRepository(db);

      expect(
        repository.listByWorkItem("item-a").map((request) => request.id),
      ).toEqual(["input-4", "input-2", "input-1"]);
    });

    test("lists nothing for an item without a stop", () => {
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.listByWorkItem("item-a")).toEqual([]);
    });
  });

  describe("listUnanswered and countUnanswered", () => {
    function setUp() {
      // 待っている止まり(新しい順に足して、並びを確かめる)。
      insert("input-late", {
        workItemId: "item-a",
        runId: "run-1-of-item-a",
        askedAt: new Date(2000),
      });
      insert("input-early", {
        workItemId: "item-b",
        runId: "run-1-of-item-b",
        askedAt: new Date(1000),
      });
      setStatus("item-a", "awaiting_input");
      setStatus("item-b", "awaiting_input");
      return createSqliteInputRequestRepository(db);
    }

    test("lists the stops that wait for a person from the oldest", () => {
      const repository = setUp();

      expect(repository.listUnanswered().map((request) => request.id)).toEqual([
        "input-early",
        "input-late",
      ]);
    });

    test("breaks a tie of the time by the ID", () => {
      insert("input-2", { askedAt: new Date(1000) });
      insert("input-1", {
        workItemId: "item-b",
        runId: "run-1-of-item-b",
        askedAt: new Date(1000),
      });
      setStatus("item-a", "awaiting_input");
      setStatus("item-b", "awaiting_input");
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.listUnanswered().map((request) => request.id)).toEqual([
        "input-1",
        "input-2",
      ]);
    });

    test("counts the stops that wait for a person", () => {
      const repository = setUp();

      expect(repository.countUnanswered()).toBe(2);
    });

    test("leaves out a stop that was answered", () => {
      const repository = setUp();
      repository.answer("input-late", null, ANSWERED_AT, "screen");

      expect([
        repository.listUnanswered().map((request) => request.id),
        repository.countUnanswered(),
      ]).toEqual([["input-early"], 1]);
    });

    test("leaves out a stop of an item that does not wait for input", () => {
      const repository = setUp();
      setStatus("item-a", "running");

      expect(repository.countUnanswered()).toBe(1);
    });

    test("leaves out a stop of an item with a delete mark", () => {
      const repository = setUp();
      createSqliteWorkItemRepository(db).markDeleted("item-a", DELETED_AT);

      expect([
        repository.listUnanswered().map((request) => request.id),
        repository.countUnanswered(),
      ]).toEqual([["input-early"], 1]);
    });

    test("leaves out a stop that is not open any more", () => {
      const repository = setUp();
      db.update(inputRequests)
        .set({ closedAt: ANSWERED_AT })
        .where(eq(inputRequests.id, "input-late"))
        .run();

      expect(repository.countUnanswered()).toBe(1);
    });

    test("leaves out a stop that a continuation run started", () => {
      const repository = setUp();
      db.update(inputRequests)
        .set({ continuationRunId: "run-2-of-item-a" })
        .where(eq(inputRequests.id, "input-late"))
        .run();

      expect(repository.countUnanswered()).toBe(1);
    });
  });

  describe("listAnswered and countAnswered", () => {
    function setUp() {
      insert("input-late", {
        workItemId: "item-a",
        runId: "run-1-of-item-a",
        answeredAt: new Date(2000),
      });
      insert("input-early", {
        workItemId: "item-b",
        runId: "run-1-of-item-b",
        answeredAt: new Date(1000),
      });
      insert("input-waiting", {
        workItemId: "item-c",
        runId: "run-1-of-item-c",
      });
      for (const id of ["item-a", "item-b", "item-c"]) {
        setStatus(id, "awaiting_input");
      }
      return createSqliteInputRequestRepository(db);
    }

    test("lists the stops that wait for a slot from the one answered first", () => {
      const repository = setUp();

      expect(repository.listAnswered().map((request) => request.id)).toEqual([
        "input-early",
        "input-late",
      ]);
    });

    test("breaks a tie of the time by the ID", () => {
      insert("input-2", { answeredAt: new Date(1000) });
      insert("input-1", {
        workItemId: "item-b",
        runId: "run-1-of-item-b",
        answeredAt: new Date(1000),
      });
      setStatus("item-a", "awaiting_input");
      setStatus("item-b", "awaiting_input");
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.listAnswered().map((request) => request.id)).toEqual([
        "input-1",
        "input-2",
      ]);
    });

    test("counts the stops that wait for a slot", () => {
      const repository = setUp();

      expect(repository.countAnswered()).toBe(2);
    });

    test("leaves out a stop of an item that does not wait for input", () => {
      const repository = setUp();
      setStatus("item-a", "running");

      expect(repository.countAnswered()).toBe(1);
    });

    test("leaves out a stop of an item with a delete mark", () => {
      const repository = setUp();
      createSqliteWorkItemRepository(db).markDeleted("item-a", DELETED_AT);

      expect(repository.countAnswered()).toBe(1);
    });

    test("leaves out a stop that a continuation run started", () => {
      const repository = setUp();
      db.update(inputRequests)
        .set({ continuationRunId: "run-2-of-item-a" })
        .where(eq(inputRequests.id, "input-late"))
        .run();

      expect(repository.listAnswered().map((request) => request.id)).toEqual([
        "input-early",
      ]);
    });

    test("leaves out a stop that was closed", () => {
      const repository = setUp();
      db.update(inputRequests)
        .set({ closedAt: ANSWERED_AT })
        .where(eq(inputRequests.id, "input-late"))
        .run();

      expect(repository.countAnswered()).toBe(1);
    });
  });

  describe("continuedEntriesOn", () => {
    test("returns one entry for each stop whose continuation run uses the worktree of the run", () => {
      insert("input-1", { continuationRunId: "run-2-of-item-a" });
      insert("input-2", {
        runId: "run-2-of-item-a",
        continuationRunId: "run-3-of-item-a",
      });
      const runs = createSqliteRunRepository(db);
      runs.update("run-2-of-item-a", { continuesRunId: "run-1-of-item-a" });
      runs.update("run-3-of-item-a", { continuesRunId: "run-1-of-item-a" });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.continuedEntriesOn("run-1-of-item-a")).toEqual([
        null,
        null,
      ]);
    });

    test("returns the entry that sent each stop on", () => {
      insert("input-1", {
        continuationRunId: "run-2-of-item-a",
        answeredEntry: "mcp",
      });
      createSqliteRunRepository(db).update("run-2-of-item-a", {
        continuesRunId: "run-1-of-item-a",
      });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.continuedEntriesOn("run-1-of-item-a")).toEqual(["mcp"]);
    });

    test("does not count the stops of another worktree", () => {
      insert("input-1", { continuationRunId: "run-2-of-item-a" });
      createSqliteRunRepository(db).update("run-2-of-item-a", {
        continuesRunId: "run-1-of-item-a",
      });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.continuedEntriesOn("run-1-of-item-b")).toEqual([]);
    });

    test("does not count a stop that no continuation run started", () => {
      insert("input-1");
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.continuedEntriesOn("run-1-of-item-a")).toEqual([]);
    });
  });

  describe("close and reopen", () => {
    function waiting() {
      insert("input-1", { answeredAt: ANSWERED_AT, note: "Use the second." });
      setStatus("item-a", "awaiting_input");
      return createSqliteInputRequestRepository(db);
    }

    test("takes an open stop out of play", () => {
      const repository = waiting();

      repository.close("input-1", DELETED_AT);

      expect(repository.findOpen("item-a")).toBeUndefined();
    });

    test("tells that it closed", () => {
      const repository = waiting();

      expect(repository.close("input-1", DELETED_AT)).toBe(true);
    });

    test("leaves out of the answered stops the stop it closed", () => {
      const repository = waiting();

      repository.close("input-1", DELETED_AT);

      expect(repository.listAnswered()).toEqual([]);
    });

    test("refuses to answer the stop it closed", () => {
      insert("input-2");
      setStatus("item-a", "awaiting_input");
      const repository = createSqliteInputRequestRepository(db);
      repository.close("input-2", DELETED_AT);

      expect(repository.answer("input-2", "late", ANSWERED_AT, "screen")).toBe(
        false,
      );
    });

    test("writes nothing for a stop that is closed already", () => {
      const repository = waiting();
      repository.close("input-1", DELETED_AT);

      expect(repository.close("input-1", new Date(9000))).toBe(false);
    });

    test("writes nothing for a stop that a continuation run started", () => {
      const repository = waiting();
      db.update(inputRequests)
        .set({ continuationRunId: "run-2-of-item-a" })
        .where(eq(inputRequests.id, "input-1"))
        .run();

      expect(repository.close("input-1", DELETED_AT)).toBe(false);
    });

    test("opens the stop again with its answer and note as they were", () => {
      const repository = waiting();
      repository.close("input-1", DELETED_AT);

      repository.reopen("input-1");

      expect([
        repository.findOpen("item-a")?.note,
        repository.findOpen("item-a")?.answeredAt,
      ]).toEqual(["Use the second.", ANSWERED_AT]);
    });

    test("opens the stop with no answer when the item was canceled while it was closed", () => {
      const repository = waiting();
      repository.close("input-1", DELETED_AT);
      setStatus("item-a", "canceled");

      repository.reopen("input-1");

      expect(repository.findOpen("item-a")?.answeredAt).toBeNull();
    });

    test("forgets who answered when the item was canceled while it was closed", () => {
      const repository = waiting();
      repository.close("input-1", DELETED_AT);
      setStatus("item-a", "canceled");

      repository.reopen("input-1");

      expect(repository.findOpen("item-a")?.answeredEntry).toBeNull();
    });

    test("keeps the note of the stop that it opened for a canceled item", () => {
      const repository = waiting();
      repository.close("input-1", DELETED_AT);
      setStatus("item-a", "canceled");

      repository.reopen("input-1");

      expect(repository.findOpen("item-a")?.note).toBe("Use the second.");
    });

    test("drops a note that came over MCP when the item was canceled while it was closed", () => {
      insert("input-1", {
        answeredAt: ANSWERED_AT,
        answeredEntry: "mcp",
        note: "Use the second.",
      });
      setStatus("item-a", "awaiting_input");
      const repository = createSqliteInputRequestRepository(db);
      repository.close("input-1", DELETED_AT);
      setStatus("item-a", "canceled");

      repository.reopen("input-1");

      expect(repository.findOpen("item-a")?.note).toBeNull();
    });

    test("does not open the stop when the item left both waiting and canceled", () => {
      const repository = waiting();
      repository.close("input-1", DELETED_AT);
      setStatus("item-a", "todo");

      repository.reopen("input-1");

      expect(repository.findOpen("item-a")).toBeUndefined();
    });

    test("does not open a stop that a continuation run started", () => {
      const repository = waiting();
      db.update(inputRequests)
        .set({ continuationRunId: "run-2-of-item-a", closedAt: DELETED_AT })
        .where(eq(inputRequests.id, "input-1"))
        .run();

      repository.reopen("input-1");

      expect(repository.findByContinuationRunId("run-2-of-item-a")).toEqual(
        expect.objectContaining({ closedAt: DELETED_AT }),
      );
    });
  });

  describe("answer", () => {
    function waiting() {
      insert("input-1");
      setStatus("item-a", "awaiting_input");
      return createSqliteInputRequestRepository(db);
    }

    test("writes the note and the time", () => {
      const repository = waiting();

      repository.answer("input-1", "Use the second.", ANSWERED_AT, "screen");

      expect([
        repository.findOpen("item-a")?.note,
        repository.findOpen("item-a")?.answeredAt,
      ]).toEqual(["Use the second.", ANSWERED_AT]);
    });

    test("tells that it wrote", () => {
      const repository = waiting();

      expect(repository.answer("input-1", null, ANSWERED_AT, "screen")).toBe(
        true,
      );
    });

    test("writes the entry that answered", () => {
      const repository = waiting();

      repository.answer("input-1", null, ANSWERED_AT, "mcp");

      expect(repository.findOpen("item-a")?.answeredEntry).toBe("mcp");
    });

    test("writes no note when the person gave none", () => {
      const repository = waiting();

      repository.answer("input-1", null, ANSWERED_AT, "screen");

      expect(repository.findOpen("item-a")?.note).toBeNull();
    });

    test("writes nothing for an item that does not wait for input", () => {
      const repository = waiting();
      setStatus("item-a", "running");

      expect([
        repository.answer("input-1", "x", ANSWERED_AT, "screen"),
        repository.findOpen("item-a")?.answeredAt,
      ]).toEqual([false, null]);
    });

    test("writes nothing for a stop that was already answered", () => {
      const repository = waiting();
      repository.answer("input-1", "first", ANSWERED_AT, "screen");

      expect([
        repository.answer("input-1", "second", new Date(5000), "screen"),
        repository.findOpen("item-a")?.note,
      ]).toEqual([false, "first"]);
    });

    test("writes nothing for a stop that was closed", () => {
      const repository = waiting();
      db.update(inputRequests).set({ closedAt: ANSWERED_AT }).run();

      expect(repository.answer("input-1", "x", ANSWERED_AT, "screen")).toBe(
        false,
      );
    });

    test("writes nothing for a stop that a continuation run started", () => {
      const repository = waiting();
      db.update(inputRequests)
        .set({ continuationRunId: "run-2-of-item-a" })
        .run();

      expect(repository.answer("input-1", "x", ANSWERED_AT, "screen")).toBe(
        false,
      );
    });

    test("writes nothing for a stop that does not exist", () => {
      const repository = waiting();

      expect(repository.answer("missing", "x", ANSWERED_AT, "screen")).toBe(
        false,
      );
    });
  });

  describe("a row that cannot be read", () => {
    test("returns the stop with a mark when its facts cannot be read", () => {
      insert("input-1", { facts: "{" });
      const repository = createSqliteInputRequestRepository(db);

      expect(repository.findOpen("item-a")).toMatchObject({
        facts: null,
        factsUnreadable: true,
        brief: null,
      });
    });

    test("reads the other stops when one has facts that cannot be read", () => {
      insert("input-1", { facts: "{", continuationRunId: "run-2-of-item-a" });
      insert("input-2", { runId: "run-2-of-item-a" });
      const repository = createSqliteInputRequestRepository(db);

      expect(
        repository.listByWorkItem("item-a").map((request) => request.facts),
      ).toEqual([FACTS, null]);
    });

    test("throws with the row ID when the failure kind is not a failure kind", () => {
      insert("input-1", { failureKind: "exploded" });
      const repository = createSqliteInputRequestRepository(db);

      expect(() => repository.findOpen("item-a")).toThrow(
        "Invalid input request row input-1: failureKind invalid_value",
      );
    });
  });
});
