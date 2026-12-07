import { describe, expect, test } from "bun:test";

import { createWorkerRegistry } from "@/client/lib/notification-worker";

type Timeout = { promise: Promise<never>; cancel: () => void };

// 手で時間切れにできる、偽のタイマー。
function manualTimeout() {
  const timeouts: { fire: () => void; canceled: boolean; ms: number }[] = [];
  const make = (ms: number): Timeout => {
    let fire: () => void = () => undefined;
    const promise = new Promise<never>((_, reject) => {
      fire = () => reject(new Error("timeout"));
    });
    const record = { fire, canceled: false, ms };
    timeouts.push(record);
    return {
      promise,
      cancel: () => {
        record.canceled = true;
      },
    };
  };
  return { make, timeouts };
}

function setUp(start: () => Promise<string>) {
  const timer = manualTimeout();
  const starts: number[] = [];
  const registry = createWorkerRegistry({
    start: () => {
      starts.push(starts.length);
      return start();
    },
    timeout: timer.make,
    timeoutMs: 5000,
  });
  return { registry, timer, starts };
}

describe("createWorkerRegistry", () => {
  test("returns the worker once it is ready", async () => {
    const { registry } = setUp(async () => "worker");

    expect(await registry.get()).toBe("worker");
  });

  test("starts only once for calls that overlap", async () => {
    const { registry, starts } = setUp(async () => "worker");

    await Promise.all([registry.get(), registry.get()]);

    expect(starts).toHaveLength(1);
  });

  test("keeps the worker for later calls", async () => {
    const { registry, starts } = setUp(async () => "worker");
    await registry.get();

    await registry.get();

    expect(starts).toHaveLength(1);
  });

  test("gives the time limit to the wait", async () => {
    const { registry, timer } = setUp(async () => "worker");

    await registry.get();

    expect(timer.timeouts.map((timeout) => timeout.ms)).toEqual([5000]);
  });

  test("cancels the timer when the worker is ready", async () => {
    const { registry, timer } = setUp(async () => "worker");

    await registry.get();

    expect(timer.timeouts.map((timeout) => timeout.canceled)).toEqual([true]);
  });

  test("returns null when starting fails", async () => {
    const { registry } = setUp(() => Promise.reject(new Error("blocked")));

    expect(await registry.get()).toBeNull();
  });

  test("tries again on a later call after a failure", async () => {
    let fail = true;
    const { registry } = setUp(async () => {
      if (fail) throw new Error("blocked");
      return "worker";
    });
    await registry.get();
    fail = false;

    expect(await registry.get()).toBe("worker");
  });

  test("tries again after a start that throws at once", async () => {
    let fail = true;
    const { registry } = setUp(() => {
      if (fail) throw new Error("blocked");
      return Promise.resolve("worker");
    });
    await registry.get();
    fail = false;

    expect(await registry.get()).toBe("worker");
  });

  test("returns null when the worker is not ready in time", async () => {
    const { registry, timer } = setUp(() => new Promise<string>(() => {}));

    const result = registry.get();
    timer.timeouts[0]?.fire();

    expect(await result).toBeNull();
  });

  test("tries again after a time out instead of waiting on the same promise", async () => {
    let hang = true;
    const { registry, timer, starts } = setUp(() =>
      hang ? new Promise<string>(() => {}) : Promise.resolve("worker"),
    );
    const first = registry.get();
    timer.timeouts[0]?.fire();
    await first;
    hang = false;

    const second = await registry.get();

    expect([second, starts.length]).toEqual(["worker", 2]);
  });
});
