import { describe, expect, test } from "bun:test";

import {
  PARALLEL_RUNS_OPTIONS,
  parseParallelRuns,
} from "@/client/features/factory/lib/parallel-runs";
import { PARALLEL_RUNS } from "@/server/domain/factory-settings";

describe("PARALLEL_RUNS_OPTIONS", () => {
  test("lists the values of the server in its order", () => {
    expect(PARALLEL_RUNS_OPTIONS.map((option) => option.value)).toEqual([
      ...PARALLEL_RUNS,
    ]);
  });

  test("writes each choice as a count of items", () => {
    expect(PARALLEL_RUNS_OPTIONS.map((option) => option.label)).toEqual([
      "1件",
      "2件",
      "3件",
    ]);
  });
});

describe("parseParallelRuns", () => {
  test("returns the number that the select returned", () => {
    expect(parseParallelRuns("2")).toBe(2);
  });

  test("returns undefined for a number out of the list", () => {
    expect(parseParallelRuns("4")).toBeUndefined();
  });

  test("returns undefined for a word that is not a number", () => {
    expect(parseParallelRuns("two")).toBeUndefined();
  });

  test("returns undefined for a number written with a leading zero", () => {
    expect(parseParallelRuns("02")).toBeUndefined();
  });
});
