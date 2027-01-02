import { describe, expect, test } from "bun:test";

import { createLoadedAhead } from "@/client/lib/loaded-ahead";

function ahead() {
  const calls = { changes: 0, refreshes: 0 };
  const store = createLoadedAhead<string>({
    changes: () => calls.changes,
    refresh: () => {
      calls.refreshes += 1;
    },
  });
  return { store, calls };
}

describe("createLoadedAhead", () => {
  test("answers with what it read", async () => {
    const { store } = ahead();

    expect(await store.read("a", async () => "log")).toBe("log");
  });

  test("hands over what was read ahead", async () => {
    const { store } = ahead();
    await store.read("a", async () => "log");

    expect(store.take("a")).toBe("log");
  });

  test("asks for a re-read when it hands something over", async () => {
    const { store, calls } = ahead();
    await store.read("a", async () => "log");
    store.take("a");

    expect(calls.refreshes).toBe(1);
  });

  test("hands it over only once, so that the re-read asks the server", async () => {
    const { store } = ahead();
    await store.read("a", async () => "log");
    store.take("a");

    expect(store.take("a")).toBeUndefined();
  });

  test("does not hand over what was read before a change of this screen", async () => {
    const { store, calls } = ahead();
    await store.read("a", async () => "log");
    calls.changes += 1;

    expect(store.take("a")).toBeUndefined();
  });

  test("does not hand over what a change of this screen overtook", async () => {
    const { store, calls } = ahead();
    await store.read("a", async () => {
      calls.changes += 1;
      return "log";
    });

    expect(store.take("a")).toBeUndefined();
  });

  test("does not hand over what was read under another key", async () => {
    const { store } = ahead();
    await store.read("a", async () => "log");

    expect(store.take("b")).toBeUndefined();
  });

  test("has nothing before the first read", () => {
    expect(ahead().store.take("a")).toBeUndefined();
  });
});
