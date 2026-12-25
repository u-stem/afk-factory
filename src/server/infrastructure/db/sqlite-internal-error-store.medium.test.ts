import { describe, expect, test } from "bun:test";

import type { InternalErrorSource } from "@/server/domain/internal-error";
import { internalErrorCounts } from "@/server/infrastructure/db/schema";
import { createSqliteInternalErrorStore } from "@/server/infrastructure/db/sqlite-internal-error-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createErrorLog } from "@/server/infrastructure/error-log";

const AT = new Date("2026-12-25T03:04:05.000Z");
const ALL = { since: null, until: null };

function setUp() {
  const db = openTestDatabase();
  const store = createSqliteInternalErrorStore(db);
  const add = (
    kind: string,
    at: Date = AT,
    source: InternalErrorSource = "run",
  ) => {
    store.add({ at, source, kind });
  };
  const rows = () => db.select().from(internalErrorCounts).all();
  return { db, store, add, rows };
}

describe("add", () => {
  test("adds one to the period that holds the time", () => {
    const { store, add } = setUp();

    add("TypeError");

    expect(
      store.countIn({
        since: new Date("2026-12-25T03:00:00.000Z"),
        until: new Date("2026-12-25T04:00:00.000Z"),
      }),
    ).toEqual([{ source: "run", kind: "TypeError", count: 1 }]);
  });

  test("keeps the same error of an hour in one row, however often it happens", () => {
    const { store, add, rows } = setUp();

    for (let turn = 0; turn < 1000; turn++) add("TypeError");

    expect([rows().length, store.countIn(ALL)]).toEqual([
      1,
      [{ source: "run", kind: "TypeError", count: 1000 }],
    ]);
  });

  test("keeps five kinds of a place, and adds the rest together", () => {
    const { store, add } = setUp();

    for (const letter of "ABCDEFG") add(`${letter}Error`);
    add("AError");

    expect(store.countIn(ALL)).toEqual([
      { source: "run", kind: "AError", count: 2 },
      { source: "run", kind: "other", count: 2 },
      { source: "run", kind: "BError", count: 1 },
      { source: "run", kind: "CError", count: 1 },
      { source: "run", kind: "DError", count: 1 },
      { source: "run", kind: "EError", count: 1 },
    ]);
  });

  test("limits the kinds of each hour and each place on its own", () => {
    const { store, add } = setUp();
    for (const letter of "ABCDE") add(`${letter}Error`);

    add("FError", new Date("2026-12-25T04:00:00.000Z"));
    add("FError", AT, "api");

    expect(
      store.countIn(ALL).filter(({ kind }) => kind === "FError"),
    ).toHaveLength(2);
  });

  test("does not keep a text that is not a kind", () => {
    const { add, rows } = setUp();

    add("UNIQUE constraint failed: SECRET");

    expect(rows().map(({ kind }) => kind)).toEqual(["other"]);
  });
});

describe("countIn", () => {
  test("takes the start of the period and leaves out its end", () => {
    const { store, add } = setUp();
    add("AError", new Date("2026-12-24T14:59:59.999Z"));
    add("BError", new Date("2026-12-24T15:00:00.000Z"));
    add("CError", new Date("2026-12-25T14:59:59.999Z"));
    add("DError", new Date("2026-12-25T15:00:00.000Z"));

    // 日本時間の12月25日。
    const counts = store.countIn({
      since: new Date("2026-12-24T15:00:00.000Z"),
      until: new Date("2026-12-25T15:00:00.000Z"),
    });

    expect(counts.map(({ kind }) => kind)).toEqual(["BError", "CError"]);
  });

  test("keeps the number of the names it does not know", () => {
    const { db, store } = setUp();
    const row = { bucketStart: new Date("2026-12-25T03:00:00.000Z"), count: 2 };
    db.insert(internalErrorCounts)
      .values([
        { ...row, source: "old_place", kind: "TypeError" },
        { ...row, source: "older_place", kind: "TypeError" },
        { ...row, source: "run", kind: "SECRET title" },
      ])
      .run();

    expect(store.countIn(ALL)).toEqual([
      { source: "other", kind: "TypeError", count: 4 },
      { source: "run", kind: "other", count: 2 },
    ]);
  });

  test("orders the same number by the place", () => {
    const { db, store, add } = setUp();
    db.insert(internalErrorCounts)
      .values({
        bucketStart: new Date("2026-12-25T03:00:00.000Z"),
        source: "unknown_place",
        kind: "TypeError",
        count: 1,
      })
      .run();
    add("TypeError", AT, "npm");
    add("TypeError", AT, "run");
    add("TypeError", AT, "api");

    expect(store.countIn(ALL).map(({ source }) => source)).toEqual([
      "api",
      "npm",
      "other",
      "run",
    ]);
  });
});

describe("countByHour", () => {
  test("adds up the places and the kinds of each hour from the time", () => {
    const { store, add } = setUp();
    const hour = (text: string) => new Date(`2026-12-25T${text}:00.000Z`);
    add("AError", hour("01:59"));
    add("AError", hour("02:00"));
    add("BError", hour("02:59"), "api");
    add("AError", hour("04:00"));

    expect(
      store
        .countByHour(hour("02:00").getTime())
        .toSorted((a, b) => a.bucketStart - b.bucketStart),
    ).toEqual([
      { bucketStart: hour("02:00").getTime(), count: 2 },
      { bucketStart: hour("04:00").getTime(), count: 1 },
    ]);
  });
});

describe("the start of the record", () => {
  test("is empty until it begins", () => {
    expect(setUp().store.recordedSince()).toBeNull();
  });

  test("does not change when the server starts again", () => {
    const { store } = setUp();
    store.beginRecording(AT);

    store.beginRecording(new Date("2026-12-26T00:00:00.000Z"));

    expect(store.recordedSince()).toEqual(AT);
  });
});

describe("purgeBefore", () => {
  const BOUNDARY = new Date("2026-12-24T15:00:00.000Z");

  test("removes the hours before the boundary, and moves the start of the record", () => {
    const { store, add } = setUp();
    store.beginRecording(new Date("2026-12-01T00:00:00.000Z"));
    add("AError", new Date("2026-12-24T14:59:59.999Z"));
    add("BError", BOUNDARY);

    const purged = store.purgeBefore(BOUNDARY.getTime());

    expect([
      purged,
      store.countIn(ALL).map(({ kind }) => kind),
      store.recordedSince(),
    ]).toEqual([1, ["BError"], BOUNDARY]);
  });

  test("keeps a record that began after the boundary", () => {
    const { store } = setUp();
    store.beginRecording(AT);

    store.purgeBefore(BOUNDARY.getTime());

    expect(store.recordedSince()).toEqual(AT);
  });
});

describe("the error log with the store", () => {
  test("keeps the count of an error when the caller rolls back", async () => {
    const { db, store } = setUp();
    const log = createErrorLog({ store, clock: { now: () => AT } })("run");

    expect(() =>
      db.transaction(() => {
        log.countError(new TypeError("boom"));
        throw new Error("rolled back");
      }),
    ).toThrow("rolled back");
    await Promise.resolve();

    expect(store.countIn(ALL)).toEqual([
      { source: "run", kind: "TypeError", count: 1 },
    ]);
  });

  test("keeps no message of a real constraint error", async () => {
    const { db, store } = setUp();
    const log = createErrorLog({ store, clock: { now: () => AT } })("run");
    const row = { bucketStart: AT, source: "SECRET", kind: "x", count: 1 };
    db.insert(internalErrorCounts).values(row).run();

    try {
      db.insert(internalErrorCounts).values(row).run();
    } catch (error) {
      log.countError(error);
    }
    await Promise.resolve();

    expect(store.countIn(ALL).map(({ kind }) => kind)).toContainEqual(
      expect.stringMatching(/SQLiteError SQLITE_CONSTRAINT_PRIMARYKEY$/),
    );
  });
});
