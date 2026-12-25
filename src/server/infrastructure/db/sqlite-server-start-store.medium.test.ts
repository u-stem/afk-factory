import { describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";

import { serverStartReason } from "@/server/domain/server-start";
import {
  failureRecording,
  serverStarts,
} from "@/server/infrastructure/db/schema";
import { createSqliteServerStartStore } from "@/server/infrastructure/db/sqlite-server-start-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const DAY_MS = 24 * 60 * 60 * 1000;
const AT = new Date("2026-12-25T03:00:00.000Z");
const later = (days: number) => new Date(AT.getTime() + days * DAY_MS);

function setUp() {
  const db = openTestDatabase();
  const store = createSqliteServerStartStore(db);
  const add = (startedAt: Date, pid = 4242) =>
    store.add({ startedAt, pid, reason: "unknown" });
  const rows = () => db.select().from(serverStarts).all();
  const since = () => db.select().from(failureRecording).all();
  return { db, store, add, rows, since };
}

describe("add and latest", () => {
  test("has no start before the first one", () => {
    expect(setUp().store.latest()).toBeNull();
  });

  test("gives the start that was added last, even when the clock went back", () => {
    const { store, add } = setUp();
    add(later(1), 1);
    add(AT, 2);

    expect(store.latest()).toEqual({ pid: 2, startedAt: AT, end: null });
  });

  test("notes the first start as the start of the record", () => {
    const { add, since } = setUp();
    add(AT);
    add(later(1));

    expect(since()).toEqual([{ subject: "server_starts", since: AT }]);
  });
});

describe("end", () => {
  test("keeps when and how the server ended, on its own row", () => {
    const { store, add, rows } = setUp();
    const first = add(AT);
    add(later(1));
    store.end(first, { at: later(2), by: "SIGHUP" });

    expect(rows().map(({ endedAt, endedBy }) => [endedAt, endedBy])).toEqual([
      [later(2), "SIGHUP"],
      [null, null],
    ]);
  });

  test("does not change an end that is already written", () => {
    const { store, add } = setUp();
    const id = add(AT);
    store.end(id, { at: later(1), by: "SIGINT" });
    store.end(id, { at: later(2), by: "SIGTERM" });

    expect(store.latest()?.end).toEqual({ at: later(1), by: "SIGINT" });
  });

  test("reads an end that it does not know as an unknown one", () => {
    const { db, store, add } = setUp();
    const id = add(AT);
    db.update(serverStarts)
      .set({ endedAt: later(1), endedBy: "SIGOLD" })
      .where(eq(serverStarts.id, id))
      .run();

    expect(store.latest()?.end).toEqual({ at: later(1), by: null });
  });
});

describe("purgeBefore", () => {
  test("removes the old starts, and moves the start of the record", () => {
    const { store, add, rows, since } = setUp();
    add(AT);
    add(later(1));
    add(later(2));

    expect([
      store.purgeBefore(later(1).getTime()),
      rows().map(({ startedAt }) => startedAt),
      since(),
    ]).toEqual([
      1,
      [later(1), later(2)],
      [{ subject: "server_starts", since: later(1) }],
    ]);
  });

  test("keeps the latest start, so that the next reason does not change", () => {
    const { store, add } = setUp();
    add(AT);
    const latest = add(later(1));
    store.end(latest, { at: later(2), by: "SIGINT" });
    const before = serverStartReason(store.latest(), []);

    const purged = store.purgeBefore(later(500).getTime());

    expect([purged, before, serverStartReason(store.latest(), [])]).toEqual([
      1,
      "manual",
      "manual",
    ]);
  });

  test("removes nothing from an empty table", () => {
    expect(setUp().store.purgeBefore(AT.getTime())).toBe(0);
  });
});
