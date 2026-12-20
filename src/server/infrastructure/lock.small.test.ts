import { describe, expect, test } from "bun:test";

import { createKeyedLock, createLock } from "@/server/infrastructure/lock";

describe("createLock", () => {
  test("starts a task after the earlier one ends", async () => {
    const lock = createLock();
    const events: string[] = [];
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const first = lock(async () => {
      events.push("first start");
      await gate;
      events.push("first end");
    });
    const second = lock(async () => {
      events.push("second start");
    });

    open();
    await Promise.all([first, second]);

    expect(events).toEqual(["first start", "first end", "second start"]);
  });

  test("runs the next task after a failed one", async () => {
    const lock = createLock();
    const failed = lock(async () => {
      throw new Error("boom");
    });

    const next = lock(async () => "ran");

    expect(await Promise.all([failed.catch(() => "failed"), next])).toEqual([
      "failed",
      "ran",
    ]);
  });

  test("returns the result of the task", async () => {
    expect(await createLock()(async () => 42)).toBe(42);
  });
});

describe("createKeyedLock", () => {
  test("starts a task of the same key after the earlier one ends", async () => {
    const lock = createKeyedLock();
    const events: string[] = [];
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const first = lock("a", async () => {
      events.push("first start");
      await gate;
      events.push("first end");
    });
    const second = lock("a", async () => {
      events.push("second start");
    });

    open();
    await Promise.all([first, second]);

    expect(events).toEqual(["first start", "first end", "second start"]);
  });

  test("does not make a task of another key wait", async () => {
    const lock = createKeyedLock();
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const held = lock("a", () => gate);

    const other = await lock("b", async () => "ran");

    open();
    await held;
    expect(other).toBe("ran");
  });

  test("runs the next task of the key after a failed one", async () => {
    const lock = createKeyedLock();
    const failed = lock("a", async () => {
      throw new Error("boom");
    });

    const next = lock("a", async () => "ran");

    expect(await Promise.all([failed.catch(() => "failed"), next])).toEqual([
      "failed",
      "ran",
    ]);
  });

  test("returns the result of the task", async () => {
    expect(await createKeyedLock()("a", async () => 42)).toBe(42);
  });

  test("takes the key again after every task of it has ended", async () => {
    const lock = createKeyedLock();
    await lock("a", async () => undefined);

    expect(await lock("a", async () => "again")).toBe("again");
  });

  test("starts a task of the same key that is added while one waits", async () => {
    const lock = createKeyedLock();
    const events: string[] = [];
    const { promise: gate, resolve: open } = Promise.withResolvers<void>();
    const first = lock("a", () => gate);
    const second = lock("a", async () => {
      events.push("second");
    });
    const third = lock("a", async () => {
      events.push("third");
    });

    open();
    await Promise.all([first, second, third]);

    expect(events).toEqual(["second", "third"]);
  });
});
