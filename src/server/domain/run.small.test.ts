import { describe, expect, test } from "bun:test";

import {
  AGENT_BRANCH_PREFIXES,
  branchName,
  FAILURE_KINDS,
  finishedPreparing,
  isCanceledMidRun,
  isCloseReason,
  isDecisionPauseReason,
  isFailureKind,
  isParkableStop,
  isPauseReason,
  isRevision,
  isRunPhase,
  isRunResult,
  latestImplementationRun,
  ownsWorkTree,
  pullRequestRunId,
  rangeBaseOf,
  RUN_PHASES,
  workTreeOwnerId,
} from "@/server/domain/run";
import type { FailureKind, RunPhase, RunResult } from "@/server/domain/run";
import type { WorkItemKind, WorkItemStatus } from "@/server/domain/work-item";

describe("branchName", () => {
  test.each<[WorkItemKind, number, number, string]>([
    ["feature", 12, 1, "feature/afk-12"],
    ["bug", 13, 1, "fix/afk-13"],
    ["chore", 14, 1, "chore/afk-14"],
    ["setup", 15, 1, "chore/afk-15"],
    ["investigation", 16, 1, "chore/afk-16"],
    ["feature", 12, 2, "feature/afk-12-2"],
  ])(
    "names the branch (%s #%d, attempt %d)",
    (kind, number, attempt, expected) => {
      expect(branchName(kind, number, attempt)).toBe(expected);
    },
  );
});

describe("AGENT_BRANCH_PREFIXES", () => {
  test("lists where the agent's branch names start", () => {
    expect(AGENT_BRANCH_PREFIXES).toEqual([
      "feature/afk-",
      "fix/afk-",
      "chore/afk-",
    ]);
  });

  test("does not list the prefix of the setup kind twice, because it shares the prefix of chore", () => {
    expect(new Set(AGENT_BRANCH_PREFIXES).size).toBe(
      AGENT_BRANCH_PREFIXES.length,
    );
  });

  test.each<[WorkItemKind]>([
    ["feature"],
    ["bug"],
    ["chore"],
    ["setup"],
    ["investigation"],
  ])("starts every branch name of a kind (%s)", (kind) => {
    expect(
      AGENT_BRANCH_PREFIXES.some((prefix) =>
        branchName(kind, 7, 2).startsWith(prefix),
      ),
    ).toBe(true);
  });
});

describe("isCanceledMidRun", () => {
  test.each<[string, WorkItemStatus, RunResult | undefined, boolean, boolean]>([
    ["canceled while running or paused", "canceled", "canceled", false, true],
    ["canceled from failed", "canceled", "failed", false, false],
    ["canceled by closing the PR", "canceled", "succeeded", false, false],
    ["canceled without a run", "canceled", undefined, false, false],
    ["not canceled", "paused", "paused", false, false],
    ["canceled while it waited for input", "canceled", "failed", true, true],
    ["waiting for input", "awaiting_input", "failed", true, false],
  ])(
    "tells whether the cancel left a run to continue (%s)",
    (_case, status, result, openStop, expected) => {
      expect(isCanceledMidRun(status, result, openStop, false)).toBe(expected);
    },
  );

  test("does not take a cancel for a closed pull request as one with a run to continue", () => {
    expect(isCanceledMidRun("canceled", "canceled", false, true)).toBe(false);
  });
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

describe("isRevision", () => {
  test.each([
    ["a run that points at the run that created the PR", "run-1", true],
    ["a run that creates the PR", null, false],
  ])(
    "tells a revision run from a run that creates the PR (%s)",
    (_case, originRunId, expected) => {
      expect(isRevision({ originRunId })).toBe(expected);
    },
  );
});

describe("rangeBaseOf", () => {
  test("starts a revision run after the head of the PR it began from", () => {
    expect(
      rangeBaseOf({ baseSha: "b".repeat(40), startSha: "a".repeat(40) }),
    ).toBe("b".repeat(40));
  });

  test("starts a run that creates the PR after its start commit", () => {
    expect(rangeBaseOf({ baseSha: null, startSha: "a".repeat(40) })).toBe(
      "a".repeat(40),
    );
  });
});

describe("workTreeOwnerId", () => {
  test("gives the run that created the PR for a revision run", () => {
    expect(
      workTreeOwnerId({
        id: "run-2",
        originRunId: "run-1",
        continuesRunId: null,
      }),
    ).toBe("run-1");
  });

  test("gives the run itself for a run that creates the PR", () => {
    expect(
      workTreeOwnerId({ id: "run-1", originRunId: null, continuesRunId: null }),
    ).toBe("run-1");
  });

  test("gives the run at the root of the chain for a run that continues it", () => {
    expect(
      workTreeOwnerId({
        id: "run-2",
        originRunId: null,
        continuesRunId: "run-1",
      }),
    ).toBe("run-1");
  });

  test("gives the run at the root of the chain for a revision run of a PR that a continuation made", () => {
    expect(
      workTreeOwnerId({
        id: "run-3",
        originRunId: "run-2",
        continuesRunId: "run-1",
      }),
    ).toBe("run-1");
  });
});

describe("ownsWorkTree", () => {
  test.each([
    ["a run that creates the PR", null, null, true],
    ["a run that continues an earlier one", null, "run-1", false],
    ["a revision run of an ordinary PR", "run-1", null, false],
    [
      "a revision run of a PR that a continuation made",
      "run-2",
      "run-1",
      false,
    ],
  ])(
    "tells a run that has its own worktree from the others (%s)",
    (_case, originRunId, continuesRunId, expected) => {
      expect(ownsWorkTree({ id: "run-3", originRunId, continuesRunId })).toBe(
        expected,
      );
    },
  );
});

describe("pullRequestRunId", () => {
  test("gives the run that created the PR for a revision run", () => {
    expect(pullRequestRunId({ id: "run-2", originRunId: "run-1" })).toBe(
      "run-1",
    );
  });

  test("gives the run itself for a run that creates the PR", () => {
    expect(pullRequestRunId({ id: "run-1", originRunId: null })).toBe("run-1");
  });
});

describe("isParkableStop", () => {
  const WORKING: readonly RunPhase[] = ["implementing", "verifying", "fixing"];
  const PREPARING_OR_LATER: readonly RunPhase[] = [
    "preparing",
    "publishing",
    "reporting",
  ];

  test.each([
    "checks_failed",
    "missing_trailer",
    "no_commits",
    "sandbox_failed",
  ] as const)("parks %s while the agent and the checks work", (kind) => {
    expect(WORKING.map((phase) => isParkableStop(kind, phase, false))).toEqual([
      true,
      true,
      true,
    ]);
  });

  // 検証を通った作業を、VM のために捨てない。
  test("parks a sandbox that failed while the pull request is made", () => {
    expect(
      PREPARING_OR_LATER.map((phase) =>
        isParkableStop("sandbox_failed", phase, false),
      ),
    ).toEqual([false, true, false]);
  });

  // 続きの実行は、準備の段階でも、前の実行の作業を持っている。
  test.each(["sandbox_failed", "setup_failed", "time_exceeded"] as const)(
    "parks %s while a continuation prepares",
    (kind) => {
      expect(isParkableStop(kind, "preparing", true)).toBe(true);
    },
  );

  // 作業の段階で準備が通らないのは、VM を作り直した実行などである。
  test("parks a setup that failed for a run that already has work", () => {
    expect(
      [...WORKING, ...PREPARING_OR_LATER].map((phase) =>
        isParkableStop("setup_failed", phase, false),
      ),
    ).toEqual([true, true, true, false, false, false]);
  });

  test.each(["checks_failed", "missing_trailer", "no_commits"] as const)(
    "fails %s before the work and from the publishing on",
    (kind) => {
      expect(
        PREPARING_OR_LATER.map((phase) => isParkableStop(kind, phase, false)),
      ).toEqual([false, false, false]);
    },
  );

  test.each(["time_exceeded", "budget_exceeded"] as const)(
    "parks %s while the agent works",
    (kind) => {
      expect(
        WORKING.map((phase) => isParkableStop(kind, phase, false)),
      ).toEqual([true, true, true]);
    },
  );

  test.each(["time_exceeded", "budget_exceeded"] as const)(
    "does not park %s while the text of the pull request is written, which falls back to a text instead",
    (kind) => {
      expect(isParkableStop(kind, "publishing", false)).toBe(false);
    },
  );

  test.each([
    "checks_failed",
    "missing_trailer",
    "no_commits",
    "time_exceeded",
    "budget_exceeded",
  ] as const)("fails %s while the design is written", (kind) => {
    expect(isParkableStop(kind, "designing", false)).toBe(false);
  });

  test.each(["time_exceeded", "budget_exceeded"] as const)(
    "fails %s while the run prepares and reports",
    (kind) => {
      expect(
        (["preparing", "reporting"] as const).map((phase) =>
          isParkableStop(kind, phase, false),
        ),
      ).toEqual([false, false]);
    },
  );

  const OTHERS: readonly FailureKind[] = FAILURE_KINDS.filter(
    (kind) =>
      ![
        "checks_failed",
        "missing_trailer",
        "no_commits",
        "time_exceeded",
        "budget_exceeded",
        "sandbox_failed",
        "setup_failed",
      ].includes(kind),
  );

  test.each(OTHERS)("never parks %s", (kind) => {
    expect(RUN_PHASES.some((phase) => isParkableStop(kind, phase, false))).toBe(
      false,
    );
  });
});

describe("latestImplementationRun", () => {
  test("skips the revision runs at the front", () => {
    const runs = [
      { id: "run-3", originRunId: "run-2" },
      { id: "run-2", originRunId: null },
      { id: "run-1", originRunId: null },
    ];

    expect(latestImplementationRun(runs)?.id).toBe("run-2");
  });

  test("gives the newest continuation run, which decides the state", () => {
    const runs = [
      { id: "run-3", originRunId: "run-2" },
      { id: "run-2", originRunId: null, continuesRunId: "run-1" },
      { id: "run-1", originRunId: null },
    ];

    expect(latestImplementationRun(runs)?.id).toBe("run-2");
  });

  test("gives nothing when every run is a revision run", () => {
    expect(
      latestImplementationRun([{ id: "run-2", originRunId: "run-1" }]),
    ).toBeUndefined();
  });
});

describe("run value guards", () => {
  test.each([
    ["failure kind", isFailureKind, "agent_error", "interrupted"],
    ["usage-limit failure", isFailureKind, "agent_error", "usage_limited"],
    ["phase", isRunPhase, "fixing", "done"],
    ["result", isRunResult, "paused", "archived"],
    ["pause reason", isPauseReason, "usage_limit", "manual"],
    ["CI pause reason", isPauseReason, "ci_files_changed", "ci"],
    ["close reason", isCloseReason, "too_big", "INTENT"],
  ])("accepts only known values (%s)", (_case, guard, known, unknown) => {
    expect([guard(known), guard(unknown)]).toEqual([true, false]);
  });
});

describe("isDecisionPauseReason", () => {
  test.each(["ci_files_changed", "design_review"] as const)(
    "is true for the reason %s",
    (reason) => {
      expect(isDecisionPauseReason(reason)).toBe(true);
    },
  );

  test.each(["user", "factory_stopped", "usage_limit"] as const)(
    "is false for the reason %s",
    (reason) => {
      expect(isDecisionPauseReason(reason)).toBe(false);
    },
  );

  test("is false for a run that is not paused", () => {
    expect(isDecisionPauseReason(null)).toBe(false);
  });
});
