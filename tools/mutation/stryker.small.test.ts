import { describe, expect, test } from "bun:test";

import { strykerConfig } from "./stryker";

const TEST_FILE = "src/server/domain/a.small.test.ts";

const config = strykerConfig(
  {
    lines: new Map([["src/server/domain/a.ts", new Set([1, 2])]]),
    testFiles: [TEST_FILE],
  },
  "/work",
  "/work/report.json",
);

describe("strykerConfig", () => {
  test("mutates only the changed lines, with 3 workers, without strings", () => {
    expect(config).toMatchObject({
      mutate: ["src/server/domain/a.ts:1-2"],
      concurrency: 3,
      mutator: { excludedMutations: ["StringLiteral"] },
      ignoreStatic: false,
    });
  });

  test("runs only the chosen tests, without coverage", () => {
    expect(config.bun).toMatchObject({
      testFiles: [TEST_FILE],
      env: { COVERAGE: "off" },
    });
  });

  test("writes only below the work folder", () => {
    expect(config).toMatchObject({
      inPlace: false,
      incremental: false,
      tempDirName: "/work/.stryker-tmp",
      reporters: ["json"],
      jsonReporter: { fileName: "/work/report.json" },
    });
  });
});
