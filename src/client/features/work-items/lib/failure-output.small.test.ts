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

  describe("a sentence of the factory before the problems", () => {
    const show = (
      failureKind: Parameters<typeof failureOutput>[0]["failureKind"],
      failureDetail: string,
    ) =>
      failureOutput({ failureKind, failedCheck: "test", failureDetail }, true);

    test("leaves out the sentence of a fix that was not started", () => {
      expect(
        show(
          "checks_failed",
          "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)\n\ncheck test failed:\n1 failed",
        ),
      ).toEqual({ output: "1 failed" });
    });

    test("leaves out the sentence of a budget that was used up", () => {
      expect(
        show(
          "budget_exceeded",
          "used up the budget of $10\n\ncheck test failed:\n1 failed",
        ),
      ).toEqual({ output: "1 failed" });
    });

    test("draws no box when the check printed nothing after the sentence", () => {
      expect(
        show(
          "checks_failed",
          "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)\n\ncheck test failed:\n",
        ),
      ).toBeNull();
    });

    test("keeps another problem that comes between the sentence and the header", () => {
      expect(
        show(
          "checks_failed",
          "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)\n\nthe worktree has uncommitted changes\n\ncheck test failed:\n1 failed",
        ),
      ).toEqual({
        output:
          "the worktree has uncommitted changes\n\ncheck test failed:\n1 failed",
      });
    });

    test("keeps the sentence when no check is named", () => {
      expect(
        failureOutput(
          {
            failureKind: "budget_exceeded",
            failedCheck: null,
            failureDetail: "used up the budget of $10",
          },
          true,
        ),
      ).toEqual({ output: "used up the budget of $10" });
    });

    test("keeps the sentence when the band does not say the same", () => {
      expect(
        failureOutput({
          failureKind: "checks_failed",
          failedCheck: "test",
          failureDetail:
            "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)\n\ncheck test failed:\n1 failed",
        }),
      ).toEqual({
        output:
          "the fix was not started because only $0.60 of the budget was left (it needs at least $1.50)\n\ncheck test failed:\n1 failed",
      });
    });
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
