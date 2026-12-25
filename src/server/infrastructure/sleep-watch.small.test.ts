import { describe, expect, test } from "bun:test";

import { createSleepWatch } from "@/server/infrastructure/sleep-watch";

const SECOND = 1000;

function setUp() {
  let now = Date.UTC(2026, 11, 2);
  let look: (() => void) | undefined;
  const intervals: number[] = [];
  const watch = createSleepWatch({
    clock: { now: () => new Date(now) },
    timers: {
      set: (run, everyMs) => {
        look = run;
        intervals.push(everyMs);
        return 1;
      },
      clear: () => {
        look = undefined;
      },
    },
  }).start();
  return {
    watch,
    intervals,
    watching: () => look !== undefined,
    pass: (seconds: number) => {
      now += seconds * SECOND;
    },
    tick: () => look?.(),
  };
}

describe("createSleepWatch", () => {
  test("does not take work that goes on for long for a sleep", () => {
    const { watch, pass, tick, intervals } = setUp();
    for (let i = 0; i < 100; i += 1) {
      pass(5);
      tick();
    }
    // 重い処理で遅れたタイマー。
    pass(30);
    tick();

    expect(watch.slept()).toBe(false);
    expect(intervals).toEqual([5 * SECOND]);
  });

  test("remembers a sleep after the Mac woke up", () => {
    const { watch, pass, tick } = setUp();
    pass(31);
    tick();
    pass(5);
    tick();

    expect(watch.slept()).toBe(true);
  });

  test("notices a sleep that ended before the timer moved", () => {
    const { watch, pass } = setUp();
    pass(3600);

    expect(watch.slept()).toBe(true);
  });

  test("stops looking", () => {
    const { watch, watching } = setUp();
    watch.stop();

    expect(watching()).toBe(false);
  });
});
