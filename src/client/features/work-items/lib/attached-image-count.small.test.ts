import { describe, expect, test } from "bun:test";

import {
  IMAGE_COUNT_KEY,
  readImageCount,
  writeImageCount,
} from "@/client/features/work-items/lib/attached-image-count";

function storageOf(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

const deny = () => {
  throw new Error("storage is not available");
};
const broken = { getItem: deny, setItem: deny, removeItem: deny };

describe("readImageCount", () => {
  test("reads what writeImageCount wrote", () => {
    const storage = storageOf();
    writeImageCount(storage, 3);

    expect(readImageCount(storage)).toBe(3);
  });

  test.each([
    ["nothing was written", storageOf()],
    ["the saved text is not a count", storageOf({ [IMAGE_COUNT_KEY]: "x" })],
    ["the saved count is negative", storageOf({ [IMAGE_COUNT_KEY]: "-1" })],
    ["there is no storage", null],
    ["the storage throws", broken],
  ])("is zero when %s", (_case, storage) => {
    expect(readImageCount(storage)).toBe(0);
  });
});

describe("writeImageCount", () => {
  test("removes the count when no image is left", () => {
    const storage = storageOf({ [IMAGE_COUNT_KEY]: "2" });

    writeImageCount(storage, 0);

    expect(storage.items.size).toBe(0);
  });

  test.each([
    ["there is no storage", null],
    ["the storage throws", broken],
  ])("does not throw when %s", (_case, storage) => {
    expect(() => {
      writeImageCount(storage, 1);
      writeImageCount(storage, 0);
    }).not.toThrow();
  });
});
