import { describe, expect, test } from "bun:test";

import { createSqlitePhoneStore } from "@/server/infrastructure/db/sqlite-phone-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-28T03:00:00.000Z");
const LATER = new Date("2026-12-28T04:00:00.000Z");

function setUp() {
  const store = createSqlitePhoneStore(openTestDatabase());
  store.add({ id: "a", name: "iPhone", keyHash: "hash-a", registeredAt: AT });
  store.add({ id: "b", name: "iPad", keyHash: "hash-b", registeredAt: LATER });
  return store;
}

describe("the phones", () => {
  test("are listed with the newest first, without the hash of the key", () => {
    expect(setUp().list()).toEqual([
      { id: "b", name: "iPad", registeredAt: LATER, lastUsedAt: null },
      { id: "a", name: "iPhone", registeredAt: AT, lastUsedAt: null },
    ]);
  });

  test("are found by the hash of the key", () => {
    expect(setUp().findByKeyHash("hash-a")).toEqual({
      id: "a",
      lastUsedAt: null,
    });
  });

  test("are not found by another hash", () => {
    expect(setUp().findByKeyHash("hash-c")).toBeNull();
  });

  test("remember when they were last used, one by one", () => {
    const store = setUp();
    store.markUsed("a", LATER);

    expect(store.list().map((phone) => phone.lastUsedAt)).toEqual([
      null,
      LATER,
    ]);
  });

  test("are not found any more after the removal", () => {
    const store = setUp();
    store.remove("a");

    expect(store.findByKeyHash("hash-a")).toBeNull();
  });

  test("the removal tells whether there was one", () => {
    const store = setUp();

    expect([store.remove("a"), store.remove("a")]).toEqual([true, false]);
  });

  test("do not share a key", () => {
    const store = setUp();

    expect(() => {
      store.add({ id: "c", name: "x", keyHash: "hash-a", registeredAt: AT });
    }).toThrow();
  });
});
