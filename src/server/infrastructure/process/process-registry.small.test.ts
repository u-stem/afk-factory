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
});
