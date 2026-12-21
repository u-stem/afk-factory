import { describe, expect, test } from "bun:test";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

describe("createProcessRegistry", () => {
  test("stops every tracked process", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    registry.track(() => stopped.push("a"), 100);
    registry.track(() => stopped.push("b"), 100);

    registry.stopAll();

    expect(stopped).toEqual(["a", "b"]);
  });

  test("does not stop a process that is no longer tracked", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    const untrack = registry.track(() => stopped.push("a"), 100);
    untrack();

    registry.stopAll();

    expect(stopped).toEqual([]);
  });

  test("stops each process only once", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    registry.track(() => stopped.push("a"), 100);

    registry.stopAll();
    registry.stopAll();

    expect(stopped).toEqual(["a"]);
  });

  test("stops a process tracked after stopAll at once", () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const stopped: string[] = [];

    registry.track(() => stopped.push("late"), 100);

    expect(stopped).toEqual(["late"]);
  });

  test("does not stop a process tracked after stopAll again at the next stopAll", () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const stopped: string[] = [];
    registry.track(() => stopped.push("late"), 100);

    registry.stopAll();

    expect(stopped).toEqual(["late"]);
  });

  test("returns a function that does nothing for a process tracked after stopAll", () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const untrack = registry.track(() => {}, 100);

    expect(untrack()).toBeUndefined();
  });
});

describe("activeCount", () => {
  test("is zero when nothing is tracked", () => {
    expect(createProcessRegistry().activeCount()).toBe(0);
  });

  test("counts each tracked child", () => {
    const registry = createProcessRegistry();
    registry.track(() => {}, 100);
    registry.track(() => {}, 101);

    expect(registry.activeCount()).toBe(2);
  });

  test("stops counting a child that was untracked", () => {
    const registry = createProcessRegistry();
    const untrack = registry.track(() => {}, 100);

    untrack();

    expect(registry.activeCount()).toBe(0);
  });

  test("does not count a background child", () => {
    const registry = createProcessRegistry();
    registry.track(() => {}, 100, { background: true });

    expect(registry.activeCount()).toBe(0);
  });

  test("counts a child that is not marked as background", () => {
    const registry = createProcessRegistry();
    registry.track(() => {}, 100, { background: false });

    expect(registry.activeCount()).toBe(1);
  });

  test("still stops a background child at stopAll", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    registry.track(() => stopped.push("guard"), 100, { background: true });

    registry.stopAll();

    expect(stopped).toEqual(["guard"]);
  });

  test("counts nothing after stopAll", () => {
    const registry = createProcessRegistry();
    registry.track(() => {}, 100);

    registry.stopAll();

    expect(registry.activeCount()).toBe(0);
  });
});

describe("createProcessRegistry with a ledger", () => {
  function setUp() {
    const events: string[] = [];
    const registry = createProcessRegistry({
      ledger: {
        record: (pid) => {
          events.push(`record ${pid}`);
          return () => {
            events.push(`forget ${pid}`);
          };
        },
      },
    });
    return { registry, events };
  }

  test("records the process group of a tracked process", () => {
    const { registry, events } = setUp();

    registry.track(() => {}, 321);

    expect(events).toEqual(["record 321"]);
  });

  test("forgets the record when the process is no longer tracked", () => {
    const { registry, events } = setUp();
    const untrack = registry.track(() => {}, 321);

    untrack();

    expect(events).toEqual(["record 321", "forget 321"]);
  });

  test("records nothing for a process tracked after stopAll", () => {
    const { registry, events } = setUp();
    registry.stopAll();

    registry.track(() => {}, 321);

    expect(events).toEqual([]);
  });
});

describe("trackWait", () => {
  test("ends a tracked wait at stopAll", () => {
    const registry = createProcessRegistry();
    const ended: string[] = [];
    registry.trackWait(() => ended.push("wait"));

    registry.stopAll();

    expect(ended).toEqual(["wait"]);
  });

  test("does not end a wait that is no longer tracked", () => {
    const registry = createProcessRegistry();
    const ended: string[] = [];
    const untrack = registry.trackWait(() => ended.push("wait"));

    untrack();
    registry.stopAll();

    expect(ended).toEqual([]);
  });

  test("ends a wait tracked after stopAll at once", () => {
    const registry = createProcessRegistry();
    const ended: string[] = [];
    registry.stopAll();

    const untrack = registry.trackWait(() => ended.push("wait"));
    untrack();

    expect(ended).toEqual(["wait"]);
  });

  test("neither counts nor records a wait", () => {
    const events: string[] = [];
    const registry = createProcessRegistry({
      ledger: {
        record: (pid) => {
          events.push(`record ${pid}`);
          return () => {};
        },
      },
    });

    registry.trackWait(() => {});

    expect(registry.activeCount()).toBe(0);
    expect(events).toEqual([]);
  });
});
