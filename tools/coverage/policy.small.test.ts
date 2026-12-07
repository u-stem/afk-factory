import { describe, expect, test } from "bun:test";

import { findShortfalls, shouldInstrument } from "./policy";

const ROOT = "/repo";

describe("shouldInstrument", () => {
  test.each([
    ["ts", "/repo/src/client/lib/theme.ts"],
    ["tsx", "/repo/src/client/app/App.tsx"],
  ])("measures a source file (%s)", (_case, path) => {
    expect(shouldInstrument(path, ROOT)).toBe(true);
  });

  test.each([
    ["test file", "/repo/src/client/lib/theme.test.ts"],
    ["test support", "/repo/src/cli/fakes.test-support.ts"],
    [
      "generated shadcn/ui component",
      "/repo/src/client/components/ui/button.tsx",
    ],
    ["outside src", "/repo/tools/coverage/policy.ts"],
    ["dependency with its own src", "/repo/node_modules/pkg/src/index.ts"],
    ["not TypeScript", "/repo/src/client/index.css"],
  ])("skips a file that is not measured (%s)", (_case, path) => {
    expect(shouldInstrument(path, ROOT)).toBe(false);
  });
});

const full = { total: 4, covered: 4 };

describe("findShortfalls", () => {
  test("passes when every metric meets the minimum", () => {
    expect(
      findShortfalls(
        { statements: full, branches: full, functions: full, lines: full },
        100,
      ),
    ).toEqual([]);
  });

  test("reports a metric below the minimum", () => {
    expect(
      findShortfalls(
        {
          statements: full,
          branches: { total: 3, covered: 2 },
          functions: full,
          lines: full,
        },
        100,
      ),
    ).toEqual([{ metric: "branches", pct: 66.66 }]);
  });

  test("treats a metric with nothing to cover as met", () => {
    expect(
      findShortfalls(
        {
          statements: full,
          branches: { total: 0, covered: 0 },
          functions: full,
          lines: full,
        },
        100,
      ),
    ).toEqual([]);
  });

  test("accepts a metric exactly at a lower minimum", () => {
    expect(
      findShortfalls(
        {
          statements: { total: 10, covered: 8 },
          branches: full,
          functions: full,
          lines: full,
        },
        80,
      ),
    ).toEqual([]);
  });
});
