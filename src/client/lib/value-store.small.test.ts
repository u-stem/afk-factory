import { describe, expect, test } from "bun:test";

import { createValueStore } from "@/client/lib/value-store";

describe("createValueStore", () => {
  test("has no value before one is set", () => {
    expect(createValueStore<string>().get()).toBeUndefined();
  });

  test("returns the value that was set", () => {
    const store = createValueStore<string>();

    store.set("a");

    expect(store.get()).toBe("a");
  });

  test("tells the listeners when a value is set", () => {
    const store = createValueStore<string>();
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });

    store.set("a");

    expect(told).toBe(1);
  });

  test("does not tell a listener that was removed", () => {
    const store = createValueStore<string>();
    let told = 0;
    const remove = store.subscribe(() => {
      told += 1;
    });
    remove();

    store.set("a");

    expect(told).toBe(0);
  });
});
