import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  AGENT_TELEMETRY_ROWS_PER_LAUNCH,
  type AgentApiCall,
} from "@/server/domain/agent-telemetry";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { runApiCalls } from "@/server/infrastructure/db/schema";
import { createSqliteAgentApiCallRepository } from "@/server/infrastructure/db/sqlite-agent-api-call-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");
const OCCURRED_AT = Date.UTC(2026, 11, 1, 1, 0, 0);

function call(overrides: Partial<AgentApiCall> = {}): AgentApiCall {
  return {
    kind: "request",
    sequence: 0,
    occurredAt: OCCURRED_AT,
    model: "claude-opus-4-8",
    querySource: "sdk",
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

// 保存した行を、通し番号の昇順で読み戻す。読み出しの入口は、この変更にはないので、表を直に読む。
function rows() {
  return db.select().from(runApiCalls).orderBy(runApiCalls.id).all();
}

beforeEach(() => {
  db = openDatabase(":memory:");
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

    expect(rows()).toMatchObject([
      {
        runId: "run-1",
        launchKey: "launch-a",
        kind: "request",
        sequence: 0,
        occurredAt: new Date(OCCURRED_AT),
        model: "claude-opus-4-8",
        querySource: "sdk",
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
      },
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
