import { describe, expect, test } from "bun:test";
import { findShortfalls, shouldInstrument } from "./policy";

const ROOT = "/repo";

describe("shouldInstrument", () => {
  test("measures a source file", () => {
    expect(shouldInstrument("/repo/src/client/lib/theme.ts", ROOT)).toBe(true);
  });

  test("measures a tsx source file", () => {
    expect(shouldInstrument("/repo/src/client/app/App.tsx", ROOT)).toBe(true);
  });

  test("skips a test file", () => {
    expect(shouldInstrument("/repo/src/client/lib/theme.test.ts", ROOT)).toBe(
      false,
    );
  });

  test("skips generated shadcn/ui components", () => {
    expect(
      shouldInstrument("/repo/src/client/components/ui/button.tsx", ROOT),
    ).toBe(false);
  });

  test("skips a file outside src", () => {
    expect(shouldInstrument("/repo/tools/coverage/policy.ts", ROOT)).toBe(
      false,
    );
  });

  test("skips a dependency that has its own src directory", () => {
    expect(shouldInstrument("/repo/node_modules/pkg/src/index.ts", ROOT)).toBe(
      false,
    );
  });

  test("skips a file that is not TypeScript", () => {
    expect(shouldInstrument("/repo/src/client/index.css", ROOT)).toBe(false);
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
