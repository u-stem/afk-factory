import { describe, expect, test } from "bun:test";

import { phonePushSubscriptions } from "@/server/infrastructure/db/schema";
import { createSqlitePhonePushStore } from "@/server/infrastructure/db/sqlite-phone-push-store";
import { createSqlitePhoneStore } from "@/server/infrastructure/db/sqlite-phone-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-28T03:00:00.000Z");
const subscriptionOf = (phoneId: string) => ({
  phoneId,
  endpoint: `https://web.push.apple.com/${phoneId}`,
  p256dh: `public-${phoneId}`,
  auth: `auth-${phoneId}`,
  told: ["one", "two"],
});
const A = subscriptionOf("a");
const B = subscriptionOf("b");

function setUp() {
  const db = openTestDatabase();
  const phones = createSqlitePhoneStore(db);
  for (const id of ["a", "b"]) {
    phones.add({ id, name: id, keyHash: `hash-${id}`, registeredAt: AT });
  }
  const store = createSqlitePhonePushStore(db);
  store.save(A);
  store.save(B);
  return { db, phones, store };
}

describe("the phones that turned the notifications on", () => {
  test("are listed", () => {
    expect(setUp().store.list()).toEqual([A, B]);
  });

  test("are found one by one", () => {
    expect(setUp().store.find("b")).toEqual(B);
  });

  test("are not found when they did not turn them on", () => {
    expect(setUp().store.find("c")).toBeNull();
  });

  test("have one address each", () => {
    const { store } = setUp();
    const moved = { ...A, endpoint: "https://web.push.apple.com/new" };
    store.save(moved);

    expect(store.list()).toEqual([moved, B]);
  });

  test("remember what they were told", () => {
    const { store } = setUp();
    store.setTold("a", A.endpoint, ["three"]);

    expect(store.list()).toEqual([{ ...A, told: ["three"] }, B]);
  });

  test("do not take what was told to an older address", () => {
    const { store } = setUp();
    store.setTold("a", "https://web.push.apple.com/older", ["three"]);

    expect(store.find("a")).toEqual(A);
  });

  test("are told everything again when the marks cannot be read", () => {
    const { db, store } = setUp();
    db.update(phonePushSubscriptions).set({ told: "{" }).run();

    expect(store.find("a")).toEqual({ ...A, told: [] });
  });

  test("can turn them off", () => {
    const { store } = setUp();
    store.remove("a");

    expect(store.list()).toEqual([B]);
  });

  test("lose only the address that is not used any more", () => {
    const { store } = setUp();
    store.remove("a", "https://web.push.apple.com/older");
    store.remove("b", B.endpoint);

    expect(store.list()).toEqual([A]);
  });

  test("hear nothing after the phone was removed", () => {
    const { phones, store } = setUp();
    const removed = phones.remove("a");

    expect([removed, store.list()]).toEqual([true, [B]]);
  });
});
