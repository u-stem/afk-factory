import { describe, expect, test } from "bun:test";

import { createSqlitePhoneOwnerStore } from "@/server/infrastructure/db/sqlite-phone-owner-store";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const FIRST = { host: "old.example.ts.net", login: "owner@example.com" };
const SECOND = { host: "new.example.ts.net", login: "owner@example.com" };

const setUp = () => createSqlitePhoneOwnerStore(openTestDatabase());

describe("the owner of the entry for phones", () => {
  test("is nobody at first", () => {
    expect(setUp().get()).toBeNull();
  });

  test("is the last one that was written", () => {
    const store = setUp();
    store.set(FIRST);
    store.set(SECOND);

    expect(store.get()).toEqual(SECOND);
  });
});
