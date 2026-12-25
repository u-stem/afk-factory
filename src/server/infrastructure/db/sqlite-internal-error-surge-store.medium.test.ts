import { describe, expect, test } from "bun:test";

import { createSqliteInternalErrorSurgeStore } from "@/server/infrastructure/db/sqlite-internal-error-surge-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-25T03:04:05.000Z");

function later(hours: number): Date {
  return new Date(AT.getTime() + hours * 60 * 60 * 1000);
}

function setUp() {
  return createSqliteInternalErrorSurgeStore(openTestDatabase());
}

describe("the surge that goes on", () => {
  test("is empty at first", () => {
    expect(setUp().open()).toBeNull();
  });

  test("is the one that started and did not end", () => {
    const store = setUp();
    store.start({ startedAt: AT, threshold: 20 });
    store.end(later(1));
    store.start({ startedAt: later(2), threshold: 45 });

    expect(store.open()).toEqual({
      startedAt: later(2),
      threshold: 45,
      endedAt: null,
    });
  });

  test("is only one", () => {
    const store = setUp();
    store.start({ startedAt: AT, threshold: 20 });

    expect(() => {
      store.start({ startedAt: later(1), threshold: 20 });
    }).toThrow();
  });

  test("does not change a surge that already ended", () => {
    const store = setUp();
    store.start({ startedAt: AT, threshold: 20 });
    store.end(later(1));

    store.end(later(2));

    expect(store.listSince(AT.getTime()).map(({ endedAt }) => endedAt)).toEqual(
      [later(1)],
    );
  });
});

describe("listSince", () => {
  test("takes the surges that ended after the time or go on", () => {
    const store = setUp();
    for (const hour of [0, 2, 4]) {
      store.start({ startedAt: later(hour), threshold: 20 });
      if (hour < 4) store.end(later(hour + 1));
    }

    expect(
      store.listSince(later(1).getTime()).map(({ startedAt }) => startedAt),
    ).toEqual([later(2), later(4)]);
  });
});

describe("purgeBefore", () => {
  test("removes the surges that ended before the boundary, and keeps one that goes on", () => {
    const store = setUp();
    for (const hour of [0, 2, 4]) {
      store.start({ startedAt: later(hour), threshold: 20 });
      if (hour < 4) store.end(later(hour + 1));
    }

    const purged = store.purgeBefore(later(3).getTime());
    store.purgeBefore(later(3).getTime());

    expect([
      purged,
      store.listSince(AT.getTime()).map(({ startedAt }) => startedAt),
    ]).toEqual([1, [later(2), later(4)]]);
  });
});
