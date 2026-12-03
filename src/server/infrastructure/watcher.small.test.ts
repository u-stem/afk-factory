import { describe, expect, test } from "bun:test";

import { createWatcher } from "@/server/infrastructure/watcher";

// 仕事が終わった後に回る、約束の後始末を流す。
async function flush(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
}

// 呼ばれた回数を数え、`finish` で、その回を終わらせる仕事。
function controlledTask() {
  const finishers: (() => void)[] = [];
  const task = () =>
    new Promise<void>((resolve) => {
      finishers.push(resolve);
    });
  return { task, finishers };
}

describe("createWatcher", () => {
  test("runs the task when it is called", () => {
    const { task, finishers } = controlledTask();

    createWatcher("do work", task, () => {})();

    expect(finishers).toHaveLength(1);
  });

  test("skips a call while the previous run has not finished", () => {
    const { task, finishers } = controlledTask();
    const watch = createWatcher("do work", task, () => {});

    watch();
    watch();

    expect(finishers).toHaveLength(1);
  });

  test("runs again once the previous run has finished", async () => {
    const { task, finishers } = controlledTask();
    const watch = createWatcher("do work", task, () => {});
    watch();
    finishers[0]?.();
    await flush();

    watch();

    expect(finishers).toHaveLength(2);
  });

  test("records the failure of a run with its label", async () => {
    const failure = new Error("database is locked");
    const logged: [string, unknown][] = [];
    const watch = createWatcher(
      "start the next work item",
      () => Promise.reject(failure),
      (message, error) => {
        logged.push([message, error]);
      },
    );

    watch();
    await flush();

    expect(logged).toEqual([["Failed to start the next work item:", failure]]);
  });

  test("runs again after a run failed", async () => {
    let calls = 0;
    const watch = createWatcher(
      "do work",
      () => {
        calls += 1;
        return Promise.reject(new Error("failed"));
      },
      () => {},
    );
    watch();
    await flush();

    watch();

    expect(calls).toBe(2);
  });

  test("records the failure with console.error by default", async () => {
    const original = console.error;
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    try {
      createWatcher("do work", () => Promise.reject(new Error("failed")))();
      await flush();
    } finally {
      console.error = original;
    }

    expect(calls).toEqual([["Failed to do work:", new Error("failed")]]);
  });
});
