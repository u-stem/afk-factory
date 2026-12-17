import { describe, expect, test } from "bun:test";

import {
  runWatchersOnce,
  scheduleWatchers,
} from "@/server/infrastructure/watcher-schedule";

// 置いたタイマーと、止めたタイマーを覚える、偽のタイマー。
function fakeTimers() {
  const set: { id: number; run: () => void; everyMs: number }[] = [];
  const cleared: number[] = [];
  return {
    set,
    cleared,
    timers: {
      set: (run: () => void, everyMs: number) => {
        const id = set.length + 1;
        set.push({ id, run, everyMs });
        return id;
      },
      clear: (id: number) => {
        cleared.push(id);
      },
    },
  };
}

describe("runWatchersOnce", () => {
  test("runs every watcher in the order of the table", () => {
    const calls: string[] = [];

    runWatchersOnce([
      { run: () => calls.push("first"), everyMs: 1 },
      { run: () => calls.push("second"), everyMs: 2 },
    ]);

    expect(calls).toEqual(["first", "second"]);
  });
});

describe("scheduleWatchers", () => {
  test("sets one timer per watcher with its interval, in the order of the table", () => {
    const { set, timers } = fakeTimers();

    scheduleWatchers(
      [
        { run: () => {}, everyMs: 15_000 },
        { run: () => {}, everyMs: 60_000 },
      ],
      timers,
    );

    expect(set.map(({ everyMs }) => everyMs)).toEqual([15_000, 60_000]);
  });

  test("hands the run function of each watcher to its timer", () => {
    const calls: string[] = [];
    const { set, timers } = fakeTimers();
    scheduleWatchers(
      [
        { run: () => calls.push("first"), everyMs: 1 },
        { run: () => calls.push("second"), everyMs: 2 },
      ],
      timers,
    );

    for (const timer of set) timer.run();

    expect(calls).toEqual(["first", "second"]);
  });

  test("does not run a watcher when it sets the timer", () => {
    const calls: string[] = [];
    const { timers } = fakeTimers();

    scheduleWatchers([{ run: () => calls.push("run"), everyMs: 1 }], timers);

    expect(calls).toEqual([]);
  });

  test("clears no timer until it is stopped", () => {
    const { cleared, timers } = fakeTimers();

    scheduleWatchers([{ run: () => {}, everyMs: 1 }], timers);

    expect(cleared).toEqual([]);
  });

  test("clears every timer it set when it is stopped", () => {
    const { set, cleared, timers } = fakeTimers();
    const stop = scheduleWatchers(
      [
        { run: () => {}, everyMs: 1 },
        { run: () => {}, everyMs: 2 },
        { run: () => {}, everyMs: 3 },
      ],
      timers,
    );

    stop();

    expect(cleared).toEqual(set.map(({ id }) => id));
  });

  test("sets no timer for an empty table", () => {
    const { set, timers } = fakeTimers();

    scheduleWatchers([], timers);

    expect(set).toEqual([]);
  });
});
