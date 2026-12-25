import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import {
  AGENT_TELEMETRY_ROWS_PER_LAUNCH,
  type AgentApiCall,
} from "@/server/domain/agent-telemetry";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { runApiCalls } from "@/server/infrastructure/db/schema";
import { createSqliteAgentApiCallRepository } from "@/server/infrastructure/db/sqlite-agent-api-call-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const OCCURRED_AT = Date.UTC(2026, 11, 1, 1, 0, 0);

function call(overrides: Partial<AgentApiCall> = {}): AgentApiCall {
  return {
    kind: "request",
    sequence: 0,
    occurredAt: OCCURRED_AT,
    model: "claude-opus-4-8",
    querySource: "sdk",
    effort: null,
    agentId: null,
    costUsdMicros: 1234,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheCreationTokens: 40,
    contextWindowSize: 1_000_000,
    durationMs: 2500,
    statusCode: null,
    errorType: null,
    ...overrides,
  };
}

let db: AppDatabase;

// 保存した行を、通し番号の昇順で、表から直に読み戻す。列を、保存したままで確かめるため。
function rows() {
  return db.select().from(runApiCalls).orderBy(runApiCalls.id).all();
}

beforeEach(() => {
  db = openTestDatabase();
  createSqliteWorkItemRepository(db).add({
    id: "item-1",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  });
  const runs = createSqliteRunRepository(db);
  for (const id of ["run-1", "run-2"]) {
    runs.add({
      extensionRepository: null,
      extensionSha: null,
      id,
      workItemId: "item-1",
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteAgentApiCallRepository", () => {
  test("stores a record with every field", () => {
    createSqliteAgentApiCallRepository(db).addAll("run-1", "launch-a", [
      call(),
    ]);

    expect(rows()).toEqual([
      expect.objectContaining({
        runId: "run-1",
        launchKey: "launch-a",
        kind: "request",
        sequence: 0,
        occurredAt: new Date(OCCURRED_AT),
        model: "claude-opus-4-8",
        querySource: "sdk",
        effort: null,
        agentId: null,
        costUsdMicros: 1234,
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheCreationTokens: 40,
        contextWindowSize: 1_000_000,
        durationMs: 2500,
        statusCode: null,
        errorType: null,
      }),
    ]);
  });

  test("stores the status code and the error type of an error record", () => {
    createSqliteAgentApiCallRepository(db).addAll("run-1", "launch-a", [
      call({ kind: "error", statusCode: 529, errorType: "overloaded_error" }),
    ]);

    expect(
      rows().map(({ kind, statusCode, errorType }) => [
        kind,
        statusCode,
        errorType,
      ]),
    ).toEqual([["error", 529, "overloaded_error"]]);
  });

  test("stores the records in the order they were given", () => {
    createSqliteAgentApiCallRepository(db).addAll("run-1", "launch-a", [
      call({ sequence: 5 }),
      call({ sequence: 2 }),
    ]);

    expect(rows().map((row) => row.sequence)).toEqual([5, 2]);
  });

  test("stores nothing for an empty list", () => {
    createSqliteAgentApiCallRepository(db).addAll("run-1", "launch-a", []);

    expect(rows()).toEqual([]);
  });

  test("keeps the first record when the same sequence arrives again", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    repository.addAll("run-1", "launch-a", [call({ inputTokens: 1 })]);

    repository.addAll("run-1", "launch-a", [call({ inputTokens: 999 })]);

    expect(rows().map((row) => row.inputTokens)).toEqual([1]);
  });

  test("keeps the same sequence of another launch", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    repository.addAll("run-1", "launch-a", [call()]);

    repository.addAll("run-1", "launch-b", [call()]);

    expect(rows().map((row) => row.launchKey)).toEqual([
      "launch-a",
      "launch-b",
    ]);
  });

  test("keeps the records after a duplicate in the same list", () => {
    createSqliteAgentApiCallRepository(db).addAll("run-1", "launch-a", [
      call({ sequence: 1 }),
      call({ sequence: 1 }),
      call({ sequence: 2 }),
    ]);

    expect(rows().map((row) => row.sequence)).toEqual([1, 2]);
  });

  test("refuses a record of a run that does not exist", () => {
    expect(() =>
      createSqliteAgentApiCallRepository(db).addAll("run-missing", "launch-a", [
        call(),
      ]),
    ).toThrow();
  });
});

describe("the row cap of one launch", () => {
  function manyCalls(count: number, from = 0): AgentApiCall[] {
    return Array.from({ length: count }, (_, index) =>
      call({ sequence: from + index }),
    );
  }

  test("stops at the cap in one list", () => {
    createSqliteAgentApiCallRepository(db).addAll(
      "run-1",
      "launch-a",
      manyCalls(AGENT_TELEMETRY_ROWS_PER_LAUNCH + 10),
    );

    expect(rows()).toHaveLength(AGENT_TELEMETRY_ROWS_PER_LAUNCH);
  });

  test("counts the rows of the earlier lists", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    repository.addAll(
      "run-1",
      "launch-a",
      manyCalls(AGENT_TELEMETRY_ROWS_PER_LAUNCH - 2),
    );

    repository.addAll(
      "run-1",
      "launch-a",
      manyCalls(10, AGENT_TELEMETRY_ROWS_PER_LAUNCH),
    );

    expect(rows()).toHaveLength(AGENT_TELEMETRY_ROWS_PER_LAUNCH);
  });

  test("does not count a duplicate against the cap", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    repository.addAll(
      "run-1",
      "launch-a",
      manyCalls(AGENT_TELEMETRY_ROWS_PER_LAUNCH - 1),
    );

    repository.addAll("run-1", "launch-a", [
      call({ sequence: 0 }),
      call({ sequence: AGENT_TELEMETRY_ROWS_PER_LAUNCH }),
    ]);

    expect(rows()).toHaveLength(AGENT_TELEMETRY_ROWS_PER_LAUNCH);
  });

  test("keeps the cap per launch", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    repository.addAll(
      "run-1",
      "launch-a",
      manyCalls(AGENT_TELEMETRY_ROWS_PER_LAUNCH),
    );

    repository.addAll("run-1", "launch-b", [call()]);

    expect(rows()).toHaveLength(AGENT_TELEMETRY_ROWS_PER_LAUNCH + 1);
  });
});

describe("listByRun", () => {
  // 検査の対象のうち、読み戻したときの形を確かめるための行。
  function add(runId: string, launchKey: string, ...records: AgentApiCall[]) {
    createSqliteAgentApiCallRepository(db).addAll(runId, launchKey, records);
  }

  test("returns the records of a run, grouped by the launch key", () => {
    add("run-1", "launch-a", call({ sequence: 0 }), call({ sequence: 1 }));
    add("run-1", "launch-b", call({ sequence: 0 }));

    const byLaunch = createSqliteAgentApiCallRepository(db).listByRun("run-1");

    expect([...byLaunch].map(([key, calls]) => [key, calls.length])).toEqual([
      ["launch-a", 2],
      ["launch-b", 1],
    ]);
  });

  test("returns every field of a record as it was stored", () => {
    const stored = call({
      kind: "error",
      statusCode: 429,
      errorType: "rate_limit_error",
      effort: "high",
      agentId: "agent-1",
    });
    add("run-1", "launch-a", stored);

    expect(
      createSqliteAgentApiCallRepository(db).listByRun("run-1").get("launch-a"),
    ).toEqual([stored]);
  });

  test("never returns the records of another run", () => {
    add("run-2", "launch-a", call());

    expect(createSqliteAgentApiCallRepository(db).listByRun("run-1").size).toBe(
      0,
    );
  });

  test("does not return the key of another run even if a launch key is shared", () => {
    add("run-1", "launch-a", call({ sequence: 0 }));
    add("run-2", "launch-b", call({ sequence: 0 }));

    expect([
      ...createSqliteAgentApiCallRepository(db).listByRun("run-1").keys(),
    ]).toEqual(["launch-a"]);
  });

  test("orders the records of a launch by the sequence", () => {
    add("run-1", "launch-a", call({ sequence: 5 }), call({ sequence: 2 }));

    expect(
      createSqliteAgentApiCallRepository(db)
        .listByRun("run-1")
        .get("launch-a")
        ?.map((record) => record.sequence),
    ).toEqual([2, 5]);
  });

  test("skips a row of a kind that is not known", () => {
    add("run-1", "launch-a", call({ sequence: 0 }), call({ sequence: 1 }));
    db.update(runApiCalls)
      .set({ kind: "something" })
      .where(eq(runApiCalls.sequence, 1))
      .run();

    expect(
      createSqliteAgentApiCallRepository(db)
        .listByRun("run-1")
        .get("launch-a")
        ?.map((record) => record.sequence),
    ).toEqual([0]);
  });

  test("skips a row of an error type that is not known", () => {
    add(
      "run-1",
      "launch-a",
      call({ sequence: 0, kind: "error", errorType: "rate_limit_error" }),
    );
    db.update(runApiCalls).set({ errorType: "<script>" }).run();

    expect(createSqliteAgentApiCallRepository(db).listByRun("run-1").size).toBe(
      0,
    );
  });

  test("returns nothing for a run that has no record", () => {
    expect(createSqliteAgentApiCallRepository(db).listByRun("run-1").size).toBe(
      0,
    );
  });
});

describe("listByLaunch", () => {
  test("returns the records of the launch only, by the sequence", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    const [first, second] = [call({ sequence: 0 }), call({ sequence: 1 })];
    repository.addAll("run-1", "launch-a", [second, first]);
    repository.addAll("run-1", "launch-b", [call()]);

    expect(repository.listByLaunch("run-1", "launch-a")).toEqual([
      first,
      second,
    ]);
  });

  test("never returns the records that another run stored under the same key", () => {
    const repository = createSqliteAgentApiCallRepository(db);
    repository.addAll("run-1", "launch-a", [call({ sequence: 0 })]);
    repository.addAll("run-2", "launch-a", [call({ sequence: 1 })]);

    expect(
      repository
        .listByLaunch("run-1", "launch-a")
        .map((record) => record.sequence),
    ).toEqual([0]);
  });
});
