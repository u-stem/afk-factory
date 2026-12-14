import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { runSessions } from "@/server/infrastructure/db/schema";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunSessionRepository } from "@/server/infrastructure/db/sqlite-run-session-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";

const CREATED_AT = new Date("2026-12-01T00:00:00.000Z");

let db: AppDatabase;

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
      attempt: id === "run-1" ? 1 : 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: CREATED_AT,
    });
  }
});

afterEach(() => {
  db.$client.close();
});

describe("createSqliteRunSessionRepository", () => {
  test("reads back a saved session", () => {
    const repository = createSqliteRunSessionRepository(db);
    const session = {
      runId: "run-1",
      role: "pre_review",
      sessionId: "session-a",
      costUsd: 0.25,
      activeMs: 4000,
    } as const;
    repository.save(session);

    expect(repository.list("run-1")).toEqual([session]);
  });

  test("reads back a session whose id was never reported", () => {
    const repository = createSqliteRunSessionRepository(db);
    const session = {
      runId: "run-1",
      role: "pre_review",
      sessionId: null,
      costUsd: 0,
      activeMs: 300,
    } as const;
    repository.save(session);

    expect(repository.list("run-1")).toEqual([session]);
  });

  test("replaces the session of the same role in the same run", () => {
    const repository = createSqliteRunSessionRepository(db);
    const first = {
      runId: "run-1",
      role: "pre_review",
      sessionId: "session-a",
      costUsd: 0.25,
      activeMs: 4000,
    } as const;
    repository.save(first);
    repository.save({ ...first, costUsd: 0.5, activeMs: 9000 });

    expect(repository.list("run-1")).toEqual([
      { ...first, costUsd: 0.5, activeMs: 9000 },
    ]);
  });

  test("keeps the sessions of other runs apart", () => {
    const repository = createSqliteRunSessionRepository(db);
    repository.save({
      runId: "run-2",
      role: "pre_review",
      sessionId: "session-b",
      costUsd: 1,
      activeMs: 1,
    });

    expect(repository.list("run-1")).toEqual([]);
  });

  test("returns nothing for a run without extra sessions", () => {
    expect(createSqliteRunSessionRepository(db).list("run-1")).toEqual([]);
  });

  test("fails to read a role it does not know", () => {
    db.insert(runSessions)
      .values({
        runId: "run-1",
        role: "unknown",
        sessionId: null,
        costUsd: 0,
        activeMs: 0,
      })
      .run();

    expect(() => createSqliteRunSessionRepository(db).list("run-1")).toThrow(
      "unknown role of an agent session: unknown",
    );
  });

  test("refuses a session of a run that does not exist", () => {
    expect(() =>
      createSqliteRunSessionRepository(db).save({
        runId: "run-missing",
        role: "pre_review",
        sessionId: null,
        costUsd: 0,
        activeMs: 0,
      }),
    ).toThrow();
  });

  test("keeps the run row untouched", () => {
    createSqliteRunSessionRepository(db).save({
      runId: "run-1",
      role: "pre_review",
      sessionId: "session-a",
      costUsd: 0.25,
      activeMs: 4000,
    });

    expect(
      db.values(
        sql`SELECT session_id, cost_usd, active_ms FROM runs WHERE id = 'run-1'`,
      ),
    ).toEqual([[null, 0, 0]]);
  });
});
