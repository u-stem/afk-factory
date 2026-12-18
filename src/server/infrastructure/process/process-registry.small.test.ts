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
