import { describe, expect, test } from "bun:test";

import { createSeenPhones } from "@/client/lib/seen-phones";

const entry = (id: string) =>
  ({
    key: `phone_registered:${id}`,
    kind: "phone_registered",
    name: id,
  }) as const;
const BACKLOG = {
  key: "idle:not_logged_in",
  kind: "start_blocked",
  reason: "not_logged_in",
} as const;

function setUp(storage: Partial<Storage> = {}) {
  const values = new Map<string, string>();
  return createSeenPhones(() => ({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    ...storage,
  }));
}

describe("seen phones", () => {
  test("gives a new phone once", () => {
    const seen = setUp();
    const first = seen.takeNew([entry("a"), BACKLOG]);

    expect([first, seen.takeNew([entry("a")])]).toEqual([[entry("a")], []]);
  });

  test("gives only the phone that was added", () => {
    const seen = setUp();
    seen.takeNew([entry("a")]);

    expect(seen.takeNew([entry("b"), entry("a")])).toEqual([entry("b")]);
  });

  test("still tells when nothing can be stored", () => {
    const fails = () => {
      throw new Error("denied");
    };
    const seen = setUp({ getItem: fails, setItem: fails });

    expect(seen.takeNew([entry("a")])).toEqual([entry("a")]);
  });
});
