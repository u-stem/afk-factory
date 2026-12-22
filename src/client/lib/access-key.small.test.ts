import { describe, expect, test } from "bun:test";

import {
  ACCESS_KEY_STORAGE_KEY,
  createAccessKeyStore,
} from "@/client/lib/access-key";

function memory(initial?: string) {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(ACCESS_KEY_STORAGE_KEY, initial);
  return {
    values,
    storage: () => ({
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    }),
  };
}

// 触れるだけで投げるブラウザの代わり。
const broken = () => {
  throw new Error("storage is not available");
};

describe("createAccessKeyStore", () => {
  test("reads the saved key", () => {
    const store = createAccessKeyStore(memory().storage);
    store.save("abc");

    expect(store.read()).toBe("abc");
  });

  test("has no key when none was saved", () => {
    expect(createAccessKeyStore(memory().storage).read()).toBeNull();
  });

  test("forgets the key that was refused", () => {
    const store = createAccessKeyStore(memory("old").storage);
    store.forget("old");

    expect(store.read()).toBeNull();
  });

  test("keeps a newer key that another tab saved", () => {
    const store = createAccessKeyStore(memory("new").storage);
    store.forget("old");

    expect(store.read()).toBe("new");
  });

  test("has no key when the storage cannot be used", () => {
    expect(createAccessKeyStore(broken).read()).toBeNull();
  });

  test("does not throw when the key cannot be saved", () => {
    expect(() => createAccessKeyStore(broken).save("abc")).not.toThrow();
  });

  test("does not throw when the key cannot be removed", () => {
    const { storage } = memory("old");
    const store = createAccessKeyStore(() => ({
      ...storage(),
      removeItem: broken,
    }));

    expect(() => store.forget("old")).not.toThrow();
  });
});
