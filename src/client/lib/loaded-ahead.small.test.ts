import { describe, expect, test } from "bun:test";

import { createLoadedAhead } from "@/client/lib/loaded-ahead";

function ahead() {
  let time = 0;
  const store = createLoadedAhead<string>({ now: () => time, maxAgeMs: 100 });
  return {
    store,
    wait: (ms: number) => {
      time += ms;
    },
  };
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

  test("hands it over only once, so that a re-read asks the server", async () => {
    const { store } = ahead();
    await store.read("a", async () => "log");
    store.take("a");

    expect(store.take("a")).toBeUndefined();
  });

  test.each([
    [100, "log"],
    [101, undefined],
  ])("after %d ms it has %p", async (ms, expected) => {
    const { store, wait } = ahead();
    await store.read("a", async () => "log");
    wait(ms);

    expect(store.take("a")).toBe(expected);
  });

  test("does not hand over what was read under another key", async () => {
    const { store } = ahead();
    await store.read("a", async () => "log");

    expect(store.take("b")).toBeUndefined();
  });

  test("answers with nothing when it cannot read", async () => {
    const { store } = ahead();

    expect(
      await store.read("a", () => Promise.reject(new Error("offline"))),
    ).toBeUndefined();
  });
});
