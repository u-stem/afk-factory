import { describe, expect, test } from "bun:test";

import {
  PARALLEL_WRITES_OPTIONS,
  parseParallelWrites,
} from "@/client/features/factory/lib/parallel-writes";
import { PARALLEL_WRITES } from "@/server/domain/factory-settings";

describe("PARALLEL_WRITES_OPTIONS", () => {
  test("lists the values of the server in its order", () => {
    expect(PARALLEL_WRITES_OPTIONS.map((option) => option.value)).toEqual([
      ...PARALLEL_WRITES,
    ]);
  });

  test("writes each choice as a count of items", () => {
    expect(PARALLEL_WRITES_OPTIONS.map((option) => option.label)).toEqual([
      "1件",
      "2件",
    ]);
  });
});

describe("parseParallelWrites", () => {
  test("returns the number that the select returned", () => {
    expect(parseParallelWrites("2")).toBe(2);
  });

  test("returns undefined for a number out of the list", () => {
    expect(parseParallelWrites("3")).toBeUndefined();
  });

  test("returns undefined for a word that is not a number", () => {
    expect(parseParallelWrites("two")).toBeUndefined();
  });
});
