import { afterEach, describe, expect, test } from "bun:test";

import {
  guardSignals,
  isGuarded,
  type SignalGuard,
} from "@/cli/service/signal-guard";

// 本物のシグナルは送らない。`process.emit` で、受けたことにする。
const guards: SignalGuard[] = [];

afterEach(() => {
  for (const guard of guards.splice(0)) guard.release();
});

function guarded(onSignal: () => void = () => {}): SignalGuard {
  const guard = guardSignals(onSignal);
  guards.push(guard);
  return guard;
}

describe("guardSignals", () => {
  test("is not interrupted before a signal", () => {
    expect(guarded().interrupted()).toBe(false);
  });

  test.each(["SIGINT", "SIGHUP", "SIGTERM"] as const)(
    "remembers %s",
    (signal) => {
      const guard = guarded();

      process.emit(signal);

      expect(guard.interrupted()).toBe(true);
    },
  );

  test("calls onSignal once however many signals come", () => {
    let calls = 0;
    guarded(() => {
      calls += 1;
    });

    process.emit("SIGINT");
    process.emit("SIGTERM");

    expect(calls).toBe(1);
  });

  test("takes its listeners away when released", () => {
    const before = process.listenerCount("SIGINT");
    guarded().release();

    expect(process.listenerCount("SIGINT")).toBe(before);
  });
});

describe("isGuarded", () => {
  test("is false when nothing is guarded", () => {
    expect(isGuarded()).toBe(false);
  });

  test("is true while a guard is held", () => {
    guarded();

    expect(isGuarded()).toBe(true);
  });

  test("is false after the guard is released", () => {
    guarded().release();

    expect(isGuarded()).toBe(false);
  });

  test("counts a guard once however many times it is released", () => {
    const first = guarded();
    guarded();
    first.release();
    first.release();

    expect(isGuarded()).toBe(true);
  });
});
