import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewChangeRequest } from "@/server/application/ports/change-request-repository";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { changeRequests } from "@/server/infrastructure/db/schema";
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
    source: "human",
    content: "Fix the title.",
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
      runId: null,
      withdrawnAt: null,
    });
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

  test("finds the oldest of several queued requests", () => {
    const requests = repository();
    requests.add(request("req-2", { requestedAt: LATER }));
    requests.add(request("req-1"));

    expect(requests.findQueued("item-a")?.id).toBe("req-1");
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

  test("stops on a row with a source that the domain does not know", () => {
    const requests = repository();
    requests.add(request("req-1", { source: "human" }));
    db.update(changeRequests)
      .set({ source: "agent" })
      .where(sql`id = 'req-1'`)
      .run();

    expect(() => requests.findQueued("item-a")).toThrow(
      "Invalid change request row req-1: source invalid_value",
    );
  });
});
