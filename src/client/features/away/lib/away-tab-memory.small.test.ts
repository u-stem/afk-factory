import { describe, expect, test } from "bun:test";

import {
  AWAY_MEMORY_KEY,
  forgetAway,
  readRememberedAway,
  rememberAway,
} from "@/client/features/away/lib/away-tab-memory";

function storageOf(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const broken = {
  getItem: () => {
    throw new Error("storage is not available");
  },
  setItem: () => {
    throw new Error("storage is not available");
  },
  removeItem: () => {
    throw new Error("storage is not available");
  },
};

describe("readRememberedAway", () => {
  test("reads what rememberAway wrote", () => {
    const storage = storageOf();
    rememberAway(storage, { id: "a", path: "/auto" });
    expect(readRememberedAway(storage)).toEqual({ id: "a", path: "/auto" });
  });

  test("returns null when nothing was remembered", () => {
    expect(readRememberedAway(storageOf())).toBeNull();
  });

  test("returns null when the saved text is not JSON", () => {
    expect(
      readRememberedAway(storageOf({ [AWAY_MEMORY_KEY]: "{not json" })),
    ).toBeNull();
  });

  test("returns null when the saved value has the wrong shape", () => {
    expect(
      readRememberedAway(
        storageOf({ [AWAY_MEMORY_KEY]: JSON.stringify({ id: 1 }) }),
      ),
    ).toBeNull();
  });

  test("returns null when the storage is not available", () => {
    expect(readRememberedAway(broken)).toBeNull();
  });

  test("returns null without a storage", () => {
    expect(readRememberedAway(null)).toBeNull();
  });
});

describe("rememberAway", () => {
  test("keeps only the latest away", () => {
    const storage = storageOf();
    rememberAway(storage, { id: "a", path: "/auto" });
    rememberAway(storage, { id: "b", path: "/held" });
    expect(readRememberedAway(storage)).toEqual({ id: "b", path: "/held" });
  });

  test("does not throw when the storage is not available", () => {
    expect(() => rememberAway(broken, { id: "a", path: "/" })).not.toThrow();
  });

  test("does not throw without a storage", () => {
    expect(() => rememberAway(null, { id: "a", path: "/" })).not.toThrow();
  });
});

describe("forgetAway", () => {
  test("drops the memory", () => {
    const storage = storageOf();
    rememberAway(storage, { id: "a", path: "/auto" });
    forgetAway(storage);
    expect(readRememberedAway(storage)).toBeNull();
  });

  test("does not throw when the storage is not available", () => {
    expect(() => forgetAway(broken)).not.toThrow();
  });

  test("does not throw without a storage", () => {
    expect(() => forgetAway(null)).not.toThrow();
  });
});
