import { describe, expect, test } from "bun:test";

import {
  createRequestableWatcher,
  createWatcher,
} from "@/server/infrastructure/watcher";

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

  test("leaves out the message of a storage error by default", async () => {
    const original = console.error;
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    const failure = new Error("SECRET value");
    failure.name = "SQLiteError";
    try {
      createWatcher("do work", () => Promise.reject(failure))();
      await flush();
    } finally {
      console.error = original;
    }

    expect(String(calls[0]?.[1])).not.toContain("SECRET");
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

describe("createRequestableWatcher", () => {
  test("runs the task when a request comes and nothing is running", () => {
    const { task, finishers } = controlledTask();

    createRequestableWatcher("do work", task, () => {}).request();

    expect(finishers).toHaveLength(1);
  });

  test("runs the task when the timer ticks and nothing is running", () => {
    const { task, finishers } = controlledTask();

    createRequestableWatcher("do work", task, () => {}).tick();

    expect(finishers).toHaveLength(1);
  });

  test("skips a tick while the previous run has not finished", () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});

    watcher.tick();
    watcher.tick();

    expect(finishers).toHaveLength(1);
  });

  test("does not run twice at once when a request comes during a run", () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});

    watcher.tick();
    watcher.request();

    expect(finishers).toHaveLength(1);
  });

  test("runs once more right after the run that a request came during", async () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});
    watcher.tick();
    watcher.request();

    finishers[0]?.();
    await flush();

    expect(finishers).toHaveLength(2);
  });

  test("collapses many requests during a run into one more run", async () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});
    watcher.tick();
    watcher.request();
    watcher.request();
    watcher.request();
    finishers[0]?.();
    await flush();

    finishers[1]?.();
    await flush();

    expect(finishers).toHaveLength(2);
  });

  test("does not run again after a run that no request came during", async () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});
    watcher.request();

    finishers[0]?.();
    await flush();

    expect(finishers).toHaveLength(1);
  });

  test("does not run again for a tick that came during a run", async () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});
    watcher.request();
    watcher.tick();

    finishers[0]?.();
    await flush();

    expect(finishers).toHaveLength(1);
  });

  test("runs once more for a request that comes during the second run", async () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {});
    watcher.request();
    watcher.request();
    finishers[0]?.();
    await flush();
    watcher.request();

    finishers[1]?.();
    await flush();

    expect(finishers).toHaveLength(3);
  });

  test("runs once more after a run that failed", async () => {
    let calls = 0;
    const watcher = createRequestableWatcher(
      "do work",
      () => {
        calls += 1;
        return Promise.reject(new Error("failed"));
      },
      () => {},
    );
    watcher.request();
    watcher.request();

    await flush();

    expect(calls).toBe(2);
  });

  test("records a task that throws before it returns a promise", async () => {
    const failure = new Error("threw at once");
    const logged: [string, unknown][] = [];
    const watcher = createRequestableWatcher(
      "do work",
      () => {
        throw failure;
      },
      (message, error) => {
        logged.push([message, error]);
      },
    );

    watcher.request();
    await flush();

    expect(logged).toEqual([["Failed to do work:", failure]]);
  });

  test("runs again after a task that threw before it returned a promise", async () => {
    let calls = 0;
    const watcher = createRequestableWatcher(
      "do work",
      () => {
        calls += 1;
        throw new Error("threw at once");
      },
      () => {},
    );
    watcher.tick();
    await flush();

    watcher.tick();

    expect(calls).toBe(2);
  });

  test("runs the task of a request at once, before it returns", () => {
    let started = false;
    const watcher = createRequestableWatcher(
      "do work",
      () => {
        started = true;
        return Promise.resolve();
      },
      () => {},
    );

    watcher.request();

    expect(started).toBe(true);
  });

  test("runs again after the recording of a failure threw", async () => {
    let calls = 0;
    const watcher = createRequestableWatcher(
      "do work",
      () => {
        calls += 1;
        return Promise.reject(new Error("failed"));
      },
      () => {
        throw new Error("the log is broken");
      },
    );
    watcher.tick();
    await flush();

    watcher.tick();

    expect(calls).toBe(2);
  });

  test("leaves no unhandled rejection when the recording of a failure threw", async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", listener);
    try {
      createRequestableWatcher(
        "do work",
        () => Promise.reject(new Error("failed")),
        () => {
          throw new Error("the log is broken");
        },
      ).request();
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
    } finally {
      process.off("unhandledRejection", listener);
    }

    expect(unhandled).toEqual([]);
  });

  test("records the failure with console.error by default", async () => {
    const original = console.error;
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    try {
      createRequestableWatcher("do work", () =>
        Promise.reject(new Error("failed")),
      ).request();
      await flush();
    } finally {
      console.error = original;
    }

    expect(calls).toEqual([["Failed to do work:", new Error("failed")]]);
  });

  test("records the failure of a run with its label", async () => {
    const failure = new Error("database is locked");
    const logged: [string, unknown][] = [];
    const watcher = createRequestableWatcher(
      "start the next work item",
      () => Promise.reject(failure),
      (message, error) => {
        logged.push([message, error]);
      },
    );

    watcher.request();
    await flush();

    expect(logged).toEqual([["Failed to start the next work item:", failure]]);
  });
});

describe("the gate of a watcher", () => {
  test("does not run the task of a tick while the gate skips", () => {
    const { task, finishers } = controlledTask();
    const watch = createWatcher("do work", task, () => {}, {
      skip: () => true,
    });

    watch();

    expect(finishers).toHaveLength(0);
  });

  test("runs the task of a tick again once the gate stops skipping", () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: true };
    const watch = createWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watch();
    gate.skipping = false;

    watch();

    expect(finishers).toHaveLength(1);
  });

  test("does not run the task of a request while the gate skips", () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => true,
    });

    watcher.request();

    expect(finishers).toHaveLength(0);
  });

  test("does not run the request that came during a run while the gate skips after it", async () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: false };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.tick();
    watcher.request();
    gate.skipping = true;

    finishers[0]?.();
    await flush();

    expect(finishers).toHaveLength(1);
  });

  test("runs the request that came during a run once the gate stops skipping and flushes", async () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: false };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.tick();
    watcher.request();
    gate.skipping = true;
    finishers[0]?.();
    await flush();
    gate.skipping = false;

    watcher.flush();

    expect(finishers).toHaveLength(2);
  });

  test("runs the request that came while the gate skips once the gate stops skipping and flushes", () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: true };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.request();
    gate.skipping = false;

    watcher.flush();

    expect(finishers).toHaveLength(1);
  });

  test("does not run the remembered request while the gate still skips on a flush", () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => true,
    });
    watcher.request();

    watcher.flush();

    expect(finishers).toHaveLength(0);
  });

  test("runs the remembered request only once however many times it flushes", async () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: true };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.request();
    gate.skipping = false;
    watcher.flush();
    finishers[0]?.();
    await flush();

    watcher.flush();

    expect(finishers).toHaveLength(1);
  });

  test("remembers many requests that came while the gate skips as one", async () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: true };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.request();
    watcher.request();
    watcher.request();
    gate.skipping = false;
    watcher.flush();
    finishers[0]?.();
    await flush();

    expect(finishers).toHaveLength(1);
  });

  test("does not run on a flush when no request was remembered", () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => false,
    });

    watcher.flush();

    expect(finishers).toHaveLength(0);
  });

  test("does not remember a tick that the gate skipped", () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: true };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.tick();
    gate.skipping = false;

    watcher.flush();

    expect(finishers).toHaveLength(0);
  });

  test("does not flush over a run that is still going", () => {
    const { task, finishers } = controlledTask();
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => false,
    });
    watcher.tick();
    watcher.request();

    watcher.flush();

    expect(finishers).toHaveLength(1);
  });

  test("answers the remembered request with the run of the next tick", async () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: true };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watcher.request();
    gate.skipping = false;
    watcher.tick();
    finishers[0]?.();
    await flush();

    watcher.flush();

    expect(finishers).toHaveLength(1);
  });

  test("lets a run that already began finish while the gate skips", async () => {
    const { task, finishers } = controlledTask();
    const gate = { skipping: false };
    const watch = createWatcher("do work", task, () => {}, {
      skip: () => gate.skipping,
    });
    watch();
    gate.skipping = true;

    finishers[0]?.();
    await flush();

    expect(finishers).toHaveLength(1);
  });

  test("counts a run while it is in progress", () => {
    const { task } = controlledTask();
    const counted = { running: 0 };
    createWatcher("do work", task, () => {}, {
      begin: () => {
        counted.running += 1;
        return () => {
          counted.running -= 1;
        };
      },
    })();

    expect(counted.running).toBe(1);
  });

  test("stops counting a run that finished", async () => {
    const { task, finishers } = controlledTask();
    const counted = { running: 0 };
    createWatcher("do work", task, () => {}, {
      begin: () => {
        counted.running += 1;
        return () => {
          counted.running -= 1;
        };
      },
    })();

    finishers[0]?.();
    await flush();

    expect(counted.running).toBe(0);
  });

  test("stops counting a run that failed", async () => {
    const counted = { running: 0 };
    createWatcher(
      "do work",
      () => Promise.reject(new Error("failed")),
      () => {},
      {
        begin: () => {
          counted.running += 1;
          return () => {
            counted.running -= 1;
          };
        },
      },
    )();

    await flush();

    expect(counted.running).toBe(0);
  });

  test("does not count a run that the gate skipped", () => {
    const { task } = controlledTask();
    const counted = { running: 0 };
    createWatcher("do work", task, () => {}, {
      skip: () => true,
      begin: () => {
        counted.running += 1;
        return () => {};
      },
    })();

    expect(counted.running).toBe(0);
  });

  test("counts the run that follows a request during a run", async () => {
    const { task, finishers } = controlledTask();
    const counted = { running: 0 };
    const watcher = createRequestableWatcher("do work", task, () => {}, {
      begin: () => {
        counted.running += 1;
        return () => {
          counted.running -= 1;
        };
      },
    });
    watcher.tick();
    watcher.request();

    finishers[0]?.();
    await flush();

    expect(counted.running).toBe(1);
  });
});
