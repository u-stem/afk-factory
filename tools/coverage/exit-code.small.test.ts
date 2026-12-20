import { describe, expect, test } from "bun:test";

import { decideExitCode } from "./exit-code";

const MISSING = "Coverage data is missing in one";

describe("decideExitCode", () => {
  test("passes when the tests and the coverage pass", () => {
    expect(
      decideExitCode({
        testExitCode: 0,
        coverageOff: false,
        coverageErrors: [],
        slowFileErrors: [],
      }),
    ).toEqual({ exitCode: 0, messages: [] });
  });

  test("fails with 1 when only the coverage fails", () => {
    expect(
      decideExitCode({
        testExitCode: 0,
        coverageOff: false,
        coverageErrors: [MISSING],
        slowFileErrors: [],
      }),
    ).toEqual({ exitCode: 1, messages: [MISSING] });
  });

  test("keeps the exit code of failed tests", () => {
    expect(
      decideExitCode({
        testExitCode: 3,
        coverageOff: false,
        coverageErrors: [],
        slowFileErrors: [],
      }).exitCode,
    ).toBe(3);
  });

  test("keeps the exit code of failed tests when the coverage fails too", () => {
    expect(
      decideExitCode({
        testExitCode: 3,
        coverageOff: false,
        coverageErrors: [MISSING],
        slowFileErrors: [],
      }),
    ).toEqual({ exitCode: 3, messages: [MISSING] });
  });

  test("fails with 1 when a signal stopped the tests", () => {
    expect(
      decideExitCode({
        testExitCode: null,
        coverageOff: false,
        coverageErrors: [],
        slowFileErrors: [],
      }),
    ).toEqual({
      exitCode: 1,
      messages: ["The test run was stopped by a signal"],
    });
  });

  test("ignores the coverage when it is off", () => {
    expect(
      decideExitCode({
        testExitCode: 0,
        coverageOff: true,
        coverageErrors: [MISSING],
        slowFileErrors: [],
      }),
    ).toEqual({ exitCode: 0, messages: [] });
  });

  test("keeps the exit code of failed tests when the coverage is off", () => {
    expect(
      decideExitCode({
        testExitCode: 2,
        coverageOff: true,
        coverageErrors: [],
        slowFileErrors: [],
      }).exitCode,
    ).toBe(2);
  });

  test("fails with 1 when a signal stopped the tests and the coverage is off", () => {
    expect(
      decideExitCode({
        testExitCode: null,
        coverageOff: true,
        coverageErrors: [],
        slowFileErrors: [],
      }).exitCode,
    ).toBe(1);
  });

  test.each([
    ["on", false],
    ["off", true],
  ])(
    "fails with 1 when only a slow file fails (coverage %s)",
    (_case, coverageOff) => {
      expect(
        decideExitCode({
          testExitCode: 0,
          coverageOff,
          coverageErrors: [],
          slowFileErrors: ["too slow"],
        }),
      ).toEqual({ exitCode: 1, messages: ["too slow"] });
    },
  );
});
