import { describe, expect, test } from "bun:test";

import { fileCoverage } from "./coverage-data.test-support";
import type { Fragment } from "./fragment";
import { mergeFragments } from "./merge";

function named(name: string, fragment: Fragment) {
  return { name, fragment };
}

function withData(path: string, hits: number[]): Fragment {
  return { instrumentedFiles: 1, data: { [path]: fileCoverage(path, hits) } };
}

describe("mergeFragments", () => {
  test("adds the hits of the same file across fragments", () => {
    const merged = mergeFragments([
      named("one", withData("/a.ts", [1, 0])),
      named("two", withData("/a.ts", [2, 1])),
    ]);

    expect(merged.data?.["/a.ts"]?.s).toEqual({ 0: 3, 1: 1 });
  });

  test("keeps the files that only one fragment has", () => {
    const merged = mergeFragments([
      named("one", withData("/a.ts", [1])),
      named("two", withData("/b.ts", [1])),
    ]);

    expect(Object.keys(merged.data ?? {}).sort()).toEqual(["/a.ts", "/b.ts"]);
  });

  test("adds the number of instrumented files", () => {
    const merged = mergeFragments([
      named("one", withData("/a.ts", [1])),
      named("two", withData("/b.ts", [1])),
    ]);

    expect(merged.instrumentedFiles).toBe(2);
  });

  test("passes when every fragment has data", () => {
    const merged = mergeFragments([named("one", withData("/a.ts", [1]))]);

    expect(merged.errors).toEqual([]);
  });

  test("passes a fragment that loaded nothing under src", () => {
    const merged = mergeFragments([
      named("one", { instrumentedFiles: 0, data: null }),
    ]);

    expect(merged.errors).toEqual([]);
  });

  test("has no data when no fragment has data", () => {
    const merged = mergeFragments([
      named("one", { instrumentedFiles: 0, data: null }),
    ]);

    expect(merged.data).toBeNull();
  });

  test("fails with the name of a fragment that instrumented files but has no data", () => {
    const merged = mergeFragments([
      named("one", withData("/a.ts", [1])),
      named("two", { instrumentedFiles: 3, data: null }),
    ]);

    expect(merged.errors).toEqual([
      "Coverage data is missing in two: 3 files were instrumented but none recorded",
    ]);
  });

  test("fails when there is no fragment", () => {
    const merged = mergeFragments([]);

    expect(merged.errors).toEqual([
      "No coverage data was written: the tests ended without running the coverage preload",
    ]);
  });
});
