import { describe, expect, test } from "bun:test";

import { fileCoverage } from "./coverage-data.test-support";
import { mergeFragments } from "./merge";

describe("mergeFragments", () => {
  test("adds the hits of the same file across fragments", () => {
    const merged = mergeFragments([
      {
        instrumentedFiles: 1,
        data: { "/a.ts": fileCoverage("/a.ts", [1, 0]) },
      },
      {
        instrumentedFiles: 1,
        data: { "/a.ts": fileCoverage("/a.ts", [2, 1]) },
      },
    ]);

    expect(merged.data?.["/a.ts"]?.s).toEqual({ 0: 3, 1: 1 });
  });

  test("keeps the files that only one fragment has", () => {
    const merged = mergeFragments([
      {
        instrumentedFiles: 1,
        data: { "/a.ts": fileCoverage("/a.ts", [1]) },
      },
      {
        instrumentedFiles: 1,
        data: { "/b.ts": fileCoverage("/b.ts", [1]) },
      },
    ]);

    expect(Object.keys(merged.data ?? {}).sort()).toEqual(["/a.ts", "/b.ts"]);
  });

  test("adds the number of instrumented files", () => {
    const merged = mergeFragments([
      { instrumentedFiles: 2, data: null },
      { instrumentedFiles: 3, data: null },
    ]);

    expect(merged.instrumentedFiles).toBe(5);
  });

  test("skips a fragment without data", () => {
    const merged = mergeFragments([
      { instrumentedFiles: 1, data: null },
      {
        instrumentedFiles: 1,
        data: { "/a.ts": fileCoverage("/a.ts", [1]) },
      },
    ]);

    expect(Object.keys(merged.data ?? {})).toEqual(["/a.ts"]);
  });

  test("has no data when no fragment has data", () => {
    const merged = mergeFragments([{ instrumentedFiles: 1, data: null }]);

    expect(merged.data).toBeNull();
  });

  test("has no data when there is no fragment", () => {
    expect(mergeFragments([]).data).toBeNull();
  });
});
