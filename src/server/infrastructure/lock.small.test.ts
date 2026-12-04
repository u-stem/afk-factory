import { describe, expect, test } from "bun:test";

import { createLock } from "@/server/infrastructure/lock";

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
