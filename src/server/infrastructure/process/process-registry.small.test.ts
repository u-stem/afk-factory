import { describe, expect, test } from "bun:test";

import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

describe("createProcessRegistry", () => {
  test("stops every tracked process", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    registry.track(() => stopped.push("a"));
    registry.track(() => stopped.push("b"));

    registry.stopAll();

    expect(stopped).toEqual(["a", "b"]);
  });

  test("does not stop a process that is no longer tracked", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    const untrack = registry.track(() => stopped.push("a"));
    untrack();

    registry.stopAll();

    expect(stopped).toEqual([]);
  });

  test("stops each process only once", () => {
    const registry = createProcessRegistry();
    const stopped: string[] = [];
    registry.track(() => stopped.push("a"));

    registry.stopAll();
    registry.stopAll();

    expect(stopped).toEqual(["a"]);
  });

  test("stops a process tracked after stopAll at once", () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const stopped: string[] = [];

    registry.track(() => stopped.push("late"));

    expect(stopped).toEqual(["late"]);
  });

  test("does not stop a process tracked after stopAll again at the next stopAll", () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const stopped: string[] = [];
    registry.track(() => stopped.push("late"));

    registry.stopAll();

    expect(stopped).toEqual(["late"]);
  });

  test("returns a function that does nothing for a process tracked after stopAll", () => {
    const registry = createProcessRegistry();
    registry.stopAll();
    const untrack = registry.track(() => {});

    expect(untrack()).toBeUndefined();
  });
});
