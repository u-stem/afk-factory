import { describe, expect, test } from "bun:test";

import { createPhoneAccess } from "@/server/application/phone-access";
import { PHONE_USED_INTERVAL_MS } from "@/server/domain/phone";

function setup() {
  let now = 1_000_000;
  const used: [string, number][] = [];
  const registered = new Map<string, { id: string; lastUsedAt: Date | null }>([
    ["hash(key-a)", { id: "a", lastUsedAt: null }],
  ]);
  const access = createPhoneAccess({
    clock: { now: () => new Date(now) },
    hash: (token) => `hash(${token})`,
    phones: {
      findByKeyHash: (keyHash) => registered.get(keyHash) ?? null,
      markUsed: (id, at) => {
        used.push([id, at.getTime()]);
        registered.set("hash(key-a)", { id, lastUsedAt: at });
      },
    },
  });
  return {
    access,
    used,
    remove: () => registered.clear(),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("phone access", () => {
  test("knows the phone by its key", () => {
    expect(setup().access("key-a")).toBe("a");
  });

  test("does not know another key", () => {
    expect(setup().access("key-b")).toBeNull();
  });

  test("does not take the stored hash for the key", () => {
    expect(setup().access("hash(key-a)")).toBeNull();
  });

  test("refuses the key at once after the removal", () => {
    const { access, remove } = setup();
    access("key-a");
    remove();

    expect(access("key-a")).toBeNull();
  });

  test("writes when the phone was used", () => {
    const { access, used } = setup();
    access("key-a");

    expect(used).toEqual([["a", 1_000_000]]);
  });

  test("does not write on every request", () => {
    const { access, used, advance } = setup();
    access("key-a");
    advance(PHONE_USED_INTERVAL_MS - 1);
    access("key-a");

    expect(used).toHaveLength(1);
  });

  test("writes again after the interval", () => {
    const { access, used, advance } = setup();
    access("key-a");
    advance(PHONE_USED_INTERVAL_MS);
    access("key-a");

    expect(used).toHaveLength(2);
  });
});
