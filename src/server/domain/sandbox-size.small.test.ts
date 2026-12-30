import { describe, expect, test } from "bun:test";

import { sandboxSizeOf } from "@/server/domain/sandbox-size";

describe("sandboxSizeOf", () => {
  const MAC = { cpus: 10, memoryMib: 16_384 };

  test("gives one sandbox half of the Mac", () => {
    expect(sandboxSizeOf(MAC, 1)).toEqual({ cpus: 5, memoryMib: 8192 });
  });

  test("shares that half between two", () => {
    expect(sandboxSizeOf(MAC, 2)).toEqual({ cpus: 2, memoryMib: 4096 });
  });

  test("gives at least one CPU", () => {
    expect(sandboxSizeOf({ ...MAC, cpus: 2 }, 2).cpus).toBe(1);
  });
});
