import { describe, expect, test } from "bun:test";

import {
  checkFileTimes,
  CI_FILE_TIME_LIMIT_MS,
  FILE_TIME_TARGET_MS,
  fileTimeLimits,
} from "./file-times";

const LIMITS = { targetMs: 30_000, ciLimitMs: 90_000 };

function timings(files: Record<string, number>): string {
  return JSON.stringify({ version: 1, files });
}

function check(
  after: string | undefined,
  options: { before?: string; ci?: boolean } = {},
) {
  return checkFileTimes({
    before: options.before,
    after,
    limits: LIMITS,
    ci: options.ci ?? false,
  });
}

const NOTHING = { notices: [], errors: [] };

describe("checkFileTimes", () => {
  test("lists the files over the target, slowest first", () => {
    const after = timings({ "a.test.ts": 30_001, "b.test.ts": 45_250 });

    expect(check(after)).toEqual({
      notices: [
        "Test files over the target of 30s (see docs/development/testing.md):\n  45.3s  b.test.ts\n  30.0s  a.test.ts",
      ],
      errors: [],
    });
  });

  test("says nothing when every file is within the target", () => {
    expect(check(timings({ "a.test.ts": 30_000 }), { ci: true })).toEqual(
      NOTHING,
    );
  });

  const SLOW = timings({ "a.test.ts": 500_000 });

  describe.each([
    ["there is no record", undefined, undefined],
    ["the record is gone", SLOW, undefined],
    ["the record is the same as before", SLOW, SLOW],
  ])("when %s", (_case, before, after) => {
    const options = before === undefined ? {} : { before };

    test("tells on CI that nothing was checked", () => {
      expect(check(after, { ...options, ci: true })).toEqual({
        notices: [
          "The test timings were not updated, so slow files were not checked",
        ],
        errors: [],
      });
    });

    test("says nothing outside CI", () => {
      expect(check(after, options)).toEqual(NOTHING);
    });
  });

  test("leaves out the old record of a file that did not run", () => {
    const before = timings({ "gone.test.ts": 95_000, "a.test.ts": 1 });
    const after = timings({ "gone.test.ts": 95_000, "a.test.ts": 2 });

    expect(check(after, { before, ci: true })).toEqual(NOTHING);
  });

  test("lists a file that was already slow in the run before", () => {
    const before = timings({ "a.test.ts": 40_000 });

    expect(
      check(timings({ "a.test.ts": 41_000 }), { before }).notices,
    ).toHaveLength(1);
  });

  test("reads the new record when the old one is broken", () => {
    expect(
      check(timings({ "a.test.ts": 41_000 }), { before: "{" }).notices,
    ).toHaveLength(1);
  });

  test("fails on CI for the files over the CI limit only", () => {
    const after = timings({ "a.test.ts": 90_000, "b.test.ts": 90_100 });

    expect(check(after, { ci: true }).errors).toEqual([
      "Test files over the CI limit of 90s (see docs/development/testing.md):\n  90.1s  b.test.ts",
    ]);
  });

  test("does not fail outside CI", () => {
    expect(check(timings({ "a.test.ts": 500_000 })).errors).toEqual([]);
  });

  test.each([
    ["broken JSON", "{"],
    ["another version", JSON.stringify({ version: 2, files: {} })],
  ])("fails on CI when the record cannot be read (%s)", (_case, after) => {
    expect(check(after, { ci: true })).toEqual({
      notices: [],
      errors: ["The test timings cannot be read"],
    });
  });

  test("only tells outside CI that the record cannot be read", () => {
    expect(check("{")).toEqual({
      notices: ["The test timings cannot be read"],
      errors: [],
    });
  });
});

describe("fileTimeLimits", () => {
  const DEFAULTS = {
    targetMs: FILE_TIME_TARGET_MS,
    ciLimitMs: CI_FILE_TIME_LIMIT_MS,
  };

  test("lowers both values", () => {
    expect(fileTimeLimits("5")).toEqual({ targetMs: 5, ciLimitMs: 5 });
  });

  test.each([
    ["nothing", undefined],
    ["an empty value", ""],
    ["not a number", "x"],
    ["zero", "0"],
    ["a larger value", "900000"],
  ])("keeps the defaults for %s", (_case, value) => {
    expect(fileTimeLimits(value)).toEqual(DEFAULTS);
  });
});
