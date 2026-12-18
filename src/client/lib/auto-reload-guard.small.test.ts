import { describe, expect, test } from "bun:test";

import {
  AUTO_RELOAD_STORAGE_KEY,
  readAutoReloads,
  reloadWithinGuard,
} from "@/client/lib/auto-reload-guard";
import {
  AUTO_RELOAD_CAP,
  AUTO_RELOAD_GAP_MS,
  NO_AUTO_RELOADS,
} from "@/client/lib/outdated-screen";

function storageOf(initial: Record<string, string>) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

function savedRecord(times: readonly number[], stopped = false) {
  return { [AUTO_RELOAD_STORAGE_KEY]: JSON.stringify({ times, stopped }) };
}

const broken = {
  getItem: () => {
    throw new Error("storage is not available");
  },
  setItem: () => {
    throw new Error("storage is not available");
  },
};

const NOW = 100_000_000;

describe("readAutoReloads", () => {
  test("reads the record that was saved", () => {
    expect(readAutoReloads(storageOf(savedRecord([1234], true)))).toEqual({
      times: [1234],
      stopped: true,
    });
  });

  test("reads an empty record when nothing was saved", () => {
    expect(readAutoReloads(storageOf({}))).toEqual(NO_AUTO_RELOADS);
  });

  test("reads an empty record from text that is not JSON", () => {
    const storage = storageOf({ [AUTO_RELOAD_STORAGE_KEY]: "soon" });
    expect(readAutoReloads(storage)).toEqual(NO_AUTO_RELOADS);
  });

  test("reads an empty record from JSON of another shape", () => {
    const storage = storageOf({ [AUTO_RELOAD_STORAGE_KEY]: '{"times":"x"}' });
    expect(readAutoReloads(storage)).toEqual(NO_AUTO_RELOADS);
  });

  test("reads an empty record when the storage is not available", () => {
    expect(readAutoReloads(broken)).toEqual(NO_AUTO_RELOADS);
  });
});

describe("reloadWithinGuard", () => {
  test("reloads when nothing was recorded", () => {
    let reloads = 0;
    reloadWithinGuard(storageOf({}), NOW, () => void (reloads += 1));
    expect(reloads).toBe(1);
  });

  test("reports that it reloaded", () => {
    expect(reloadWithinGuard(storageOf({}), NOW, () => undefined)).toBe(true);
  });

  test("records the time of the reload", () => {
    const storage = storageOf({});
    reloadWithinGuard(storage, NOW, () => undefined);
    expect(readAutoReloads(storage)).toEqual({ times: [NOW], stopped: false });
  });

  test("does not reload right after a reload", () => {
    let reloads = 0;
    const storage = storageOf(savedRecord([NOW]));
    reloadWithinGuard(storage, NOW + 1, () => void (reloads += 1));
    expect(reloads).toBe(0);
  });

  test("reports that it did not reload right after a reload", () => {
    const storage = storageOf(savedRecord([NOW]));
    expect(reloadWithinGuard(storage, NOW + 1, () => undefined)).toBe(false);
  });

  test("stops for good at the cap and records it", () => {
    const times = Array.from(
      { length: AUTO_RELOAD_CAP },
      (_, index) => NOW + index * AUTO_RELOAD_GAP_MS,
    );
    const storage = storageOf(savedRecord(times));
    reloadWithinGuard(
      storage,
      NOW + AUTO_RELOAD_CAP * AUTO_RELOAD_GAP_MS,
      () => undefined,
    );
    expect(readAutoReloads(storage).stopped).toBe(true);
  });

  test("does not reload when the record cannot be saved", () => {
    let reloads = 0;
    const readOnly = {
      getItem: () => null,
      setItem: () => {
        throw new Error("storage is full");
      },
    };
    reloadWithinGuard(readOnly, NOW, () => void (reloads += 1));
    expect(reloads).toBe(0);
  });

  test("does not reload without a storage", () => {
    expect(reloadWithinGuard(null, NOW, () => undefined)).toBe(false);
  });
});
