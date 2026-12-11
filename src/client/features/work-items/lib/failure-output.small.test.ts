import { describe, expect, test } from "bun:test";

import { failureOutput } from "@/client/features/work-items/lib/failure-output";

describe("failureOutput", () => {
  test("shows nothing without a detail", () => {
    expect(
      failureOutput({
        failureKind: null,
        failedCheck: null,
        failureDetail: null,
      }),
    ).toBeNull();
  });

  test.each([
    ["no failed check", null, "agent exited with 1"],
    [
      "another problem comes first",
      "test",
      "the worktree has uncommitted changes\n\ncheck test failed:\n1 failed",
    ],
    ["the header names another check", "lint", "check test failed:\n1 failed"],
  ])("shows the whole detail (%s)", (_case, failedCheck, failureDetail) => {
    expect(
      failureOutput({
        failureKind: "checks_failed",
        failedCheck,
        failureDetail,
      }),
    ).toEqual({
      output: failureDetail,
    });
  });

  test("shows only the output after the header of the failed check", () => {
    expect(
      failureOutput({
        failureKind: "checks_failed",
        failedCheck: "test",
        failureDetail: "check test failed:\n1 failed\n2 passed",
      }),
    ).toEqual({ output: "1 failed\n2 passed" });
  });

  test.each([
    ["nothing", "check test failed:\n"],
    ["only blank lines", "check test failed:\n\n  \n"],
  ])("reports a check that printed nothing (%s)", (_case, failureDetail) => {
    expect(
      failureOutput({
        failureKind: "checks_failed",
        failedCheck: "test",
        failureDetail,
      }),
    ).toBe("no_output");
  });

  test("shows nothing for the fixed sentence of a run that made no commits", () => {
    expect(
      failureOutput({
        failureKind: "no_commits",
        failedCheck: null,
        failureDetail: "the agent made no commits",
      }),
    ).toBeNull();
  });

  test.each([
    [
      "another sentence of a run that made no commits",
      "no_commits",
      "the agent made no commits, but it replied that it fixed the request",
    ],
    [
      "the same sentence under another kind",
      "agent_error",
      "the agent made no commits",
    ],
  ] as const)("keeps %s", (_case, failureKind, failureDetail) => {
    expect(
      failureOutput({ failureKind, failedCheck: null, failureDetail }),
    ).toEqual({ output: failureDetail });
  });
});
