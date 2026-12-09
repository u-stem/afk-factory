import { describe, expect, test } from "bun:test";

import { fileCoverage } from "./coverage-data.test-support";
import { evaluateCoverage } from "./report";

describe("evaluateCoverage", () => {
  test("passes when everything is covered", () => {
    const { error } = evaluateCoverage(
      { "/a.ts": fileCoverage("/a.ts", [1, 2]) },
      1,
    );

    expect(error).toBeUndefined();
  });

  test("fails with the metrics below the minimum", () => {
    const { error } = evaluateCoverage(
      { "/a.ts": fileCoverage("/a.ts", [1, 0]) },
      1,
    );

    expect(error).toBe("Coverage is below 100%: statements 50%, lines 50%");
  });

  test("returns the data to report", () => {
    const { coverageMap } = evaluateCoverage(
      { "/a.ts": fileCoverage("/a.ts", [1]) },
      1,
    );

    expect(coverageMap?.files()).toEqual(["/a.ts"]);
  });

  test("fails when files were instrumented but there is no data", () => {
    const { error } = evaluateCoverage(null, 1);

    expect(error).toBe("Coverage data is missing: instrumentation did not run");
  });

  test("passes when nothing was instrumented and there is no data", () => {
    const { error } = evaluateCoverage(null, 0);

    expect(error).toBeUndefined();
  });
});
