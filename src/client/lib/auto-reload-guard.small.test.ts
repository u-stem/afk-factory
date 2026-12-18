import { describe, expect, test } from "bun:test";

import {
  AUTO_RELOAD_STORAGE_KEY,
  readAutoReloadAt,
  recordAutoReload,
  reloadWithinGuard,
} from "@/client/lib/auto-reload-guard";

function storageOf(initial: Record<string, string>) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

const broken = {
  getItem: () => {
    throw new Error("storage is not available");
  },
  setItem: () => {
    throw new Error("storage is not available");
  },
};

describe("readAutoReloadAt", () => {
  test("reads the time that was recorded", () => {
    const storage = storageOf({ [AUTO_RELOAD_STORAGE_KEY]: "1234" });
    expect(readAutoReloadAt(storage)).toBe(1234);
  });

  test("reads nothing when nothing was recorded", () => {
    expect(readAutoReloadAt(storageOf({}))).toBeNull();
  });

  test("reads nothing from a value that is not a time", () => {
    const storage = storageOf({ [AUTO_RELOAD_STORAGE_KEY]: "soon" });
    expect(readAutoReloadAt(storage)).toBeNull();
  });
});

describe("recordAutoReload", () => {
  test("records the time", () => {
    const storage = storageOf({});
    recordAutoReload(storage, 5678);
    expect(storage.items.get(AUTO_RELOAD_STORAGE_KEY)).toBe("5678");
  });

  test("reports that the time was recorded", () => {
    expect(recordAutoReload(storageOf({}), 5678)).toBe(true);
  });

  test("reports that the time could not be recorded", () => {
    expect(recordAutoReload(broken, 5678)).toBe(false);
  });

  test("reads nothing when the storage is not available", () => {
    expect(readAutoReloadAt(broken)).toBeNull();
  });
});

describe("reloadWithinGuard", () => {
  test("reloads when nothing was recorded", () => {
    let reloads = 0;
    reloadWithinGuard(storageOf({}), 100_000, () => void (reloads += 1));
    expect(reloads).toBe(1);
  });

  test("records the time of the reload", () => {
    const storage = storageOf({});
    reloadWithinGuard(storage, 100_000, () => undefined);
    expect(storage.items.get(AUTO_RELOAD_STORAGE_KEY)).toBe("100000");
  });

  test("reports that it reloaded", () => {
    expect(reloadWithinGuard(storageOf({}), 100_000, () => undefined)).toBe(
      true,
    );
  });

  test("does not reload right after a reload", () => {
    let reloads = 0;
    const storage = storageOf({ [AUTO_RELOAD_STORAGE_KEY]: "100000" });
    reloadWithinGuard(storage, 100_001, () => void (reloads += 1));
    expect(reloads).toBe(0);
  });

  test("reports that it did not reload right after a reload", () => {
    const storage = storageOf({ [AUTO_RELOAD_STORAGE_KEY]: "100000" });
    expect(reloadWithinGuard(storage, 100_001, () => undefined)).toBe(false);
  });

  test("does not reload when the time cannot be recorded", () => {
    let reloads = 0;
    const readOnly = {
      getItem: () => null,
      setItem: () => {
        throw new Error("storage is full");
      },
    };
    reloadWithinGuard(readOnly, 100_000, () => void (reloads += 1));
    expect(reloads).toBe(0);
  });

  test("does not reload without a storage", () => {
    expect(reloadWithinGuard(null, 100_000, () => undefined)).toBe(false);
  });
});
