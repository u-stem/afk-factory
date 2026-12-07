import { describe, expect, test } from "bun:test";

import {
  CHANGED_BEFORE_START_DETAIL,
  INTERRUPTED_RUN_DETAIL,
  isAbortedRun,
} from "@/server/application/aborted-runs";

type Input = Parameters<typeof isAbortedRun>[0];

const ABORTED: Input = {
  result: "failed",
  failureKind: "agent_error",
  failureDetail: INTERRUPTED_RUN_DETAIL,
};

describe("isAbortedRun", () => {
  test.each([
    ["a run interrupted by the factory stopping", INTERRUPTED_RUN_DETAIL],
    ["a run that could not start", CHANGED_BEFORE_START_DETAIL],
  ])("is true for %s", (_case, failureDetail) => {
    expect(isAbortedRun({ ...ABORTED, failureDetail })).toBe(true);
  });

  test.each([
    ["an agent error with another detail", { failureDetail: "boom" }],
    ["an agent error without a detail", { failureDetail: null }],
    ["another failure kind", { failureKind: "checks_failed" }],
    ["a run that did not fail", { result: "succeeded", failureKind: null }],
  ] as const)("is false for %s", (_case, change) => {
    expect(isAbortedRun({ ...ABORTED, ...change })).toBe(false);
  });
});
