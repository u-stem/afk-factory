import { describe, expect, test } from "bun:test";

import {
  branchName,
  finishedPreparing,
  isCanceledMidRun,
  isFailureKind,
  isPauseReason,
  isRunPhase,
  isRunResult,
} from "@/server/domain/run";
import type { RunPhase, RunResult } from "@/server/domain/run";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

describe("branchName", () => {
  test.each<[WorkItemKind, number, number, string]>([
    ["feature", 12, 1, "feature/afk-12"],
    ["bug", 13, 1, "fix/afk-13"],
    ["chore", 14, 1, "chore/afk-14"],
    ["feature", 12, 2, "feature/afk-12-2"],
  ])(
    "names the branch (%s #%d, attempt %d)",
    (kind, number, attempt, expected) => {
      expect(branchName(kind, number, attempt)).toBe(expected);
    },
  );
});

describe("isCanceledMidRun", () => {
  test.each<[string, WorkItemStatus, RunResult | undefined, boolean]>([
    ["canceled while running or paused", "canceled", "canceled", true],
    ["canceled from failed", "canceled", "failed", false],
    ["canceled by closing the PR", "canceled", "succeeded", false],
    ["canceled without a run", "canceled", undefined, false],
    ["not canceled", "paused", "paused", false],
  ])(
    "tells whether the cancel left a run to continue (%s)",
    (_case, status, result, expected) => {
      expect(
        isCanceledMidRun(status, result === undefined ? undefined : { result }),
      ).toBe(expected);
    },
  );
});

describe("finishedPreparing", () => {
  test.each<[string | null, RunPhase, boolean]>([
    ["a".repeat(40), "implementing", true],
    ["a".repeat(40), "publishing", true],
    ["a".repeat(40), "preparing", false],
    [null, "implementing", false],
  ])(
    "answers whether the run finished preparing (%s, %s)",
    (startSha, phase, expected) => {
      expect(finishedPreparing({ startSha, phase })).toBe(expected);
    },
  );
});

describe("run value guards", () => {
  test.each([
    ["failure kind", isFailureKind, "agent_error", "interrupted"],
    ["usage-limit failure", isFailureKind, "agent_error", "usage_limited"],
    ["phase", isRunPhase, "fixing", "done"],
    ["result", isRunResult, "paused", "archived"],
    ["pause reason", isPauseReason, "usage_limit", "manual"],
  ])("accepts only known values (%s)", (_case, guard, known, unknown) => {
    expect([guard(known), guard(unknown)]).toEqual([true, false]);
  });
});
