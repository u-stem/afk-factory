import { describe, expect, test } from "bun:test";

import {
  CI_FIX_LIMIT,
  CI_REPAIR_REASONS,
  CI_REPAIR_STATES,
  CI_RERUN_APPEAR_MS,
  ciDeclineReason,
  type CiFixOutcome,
  type CiFixProgress,
  ciFixStreak,
  ciRepairActor,
  type CiRepairFacts,
  ciRerunTargets,
  isCiFailureCause,
  isCiRepairReason,
  isCiRepairState,
  isOpenCiRepair,
  judgeCiFix,
  judgeCiRepair,
  judgeCiRerun,
} from "@/server/domain/ci-repair";
import type { CommitCheck } from "@/server/domain/commit-checks";

const SHA = "a".repeat(40);
const MINUTE = 60 * 1000;

const READY: CiRepairFacts = {
  kind: "feature",
  autoRun: true,
  defaultBranch: "main",
  baseRefName: "main",
  headSha: SHA,
  pushedSha: SHA,
  approved: false,
  autoMerge: false,
  commentIntake: "active",
  ciFixes: 0,
  ciFixLimit: CI_FIX_LIMIT,
  review: "settled",
  queued: false,
  conflicting: false,
  conflictNeedsPerson: false,
  factoryHolds: [],
};

describe("judgeCiRepair", () => {
  test.each([
    [1, 1, "ci_fix_limit"],
    [CI_FIX_LIMIT, CI_FIX_LIMIT + 1, null],
  ] as const)(
    "after %s fixes with the limit of %s, answers %s",
    (ciFixes, ciFixLimit, held) => {
      expect(judgeCiRepair({ ...READY, ciFixes, ciFixLimit })).toBe(held);
    },
  );

  test("starts when nothing holds it", () => {
    expect(judgeCiRepair(READY)).toBeNull();
  });

  test.each<[string, Partial<CiRepairFacts>, string]>([
    ["a setup item", { kind: "setup" }, "setup_item"],
    ["auto run off", { autoRun: false }, "auto_run_off"],
    ["another base", { baseRefName: "develop" }, "base_not_default"],
    [
      "an unknown default branch",
      { defaultBranch: null, baseRefName: null },
      "base_not_default",
    ],
    ["a head of a person", { pushedSha: "b".repeat(40) }, "head_unverified"],
    ["a head without a record", { pushedSha: null }, "head_unverified"],
    ["an approved one", { approved: true }, "review_state_unsafe"],
    ["an unreadable approval", { approved: null }, "review_state_unsafe"],
    ["auto merge", { autoMerge: true }, "review_state_unsafe"],
    ["an unreadable auto merge", { autoMerge: null }, "review_state_unsafe"],
    ["the limit", { commentIntake: "paused_limit" }, "limit_reached"],
    ["the limit of the fixes", { ciFixes: CI_FIX_LIMIT }, "ci_fix_limit"],
    ["findings left", { review: "not_fixed" }, "findings_not_fixed"],
    ["unreadable records", { review: "unreadable" }, "state_unreadable"],
    ["a pending review", { review: "pending" }, "review_pending"],
    ["a review that is not sent", { review: "unsent" }, "review_unsent"],
    [
      "a review that waits for a person",
      { review: "needs_person" },
      "review_needs_person",
    ],
    ["a queued request", { queued: true }, "request_queued"],
    ["a conflict", { conflicting: true }, "conflicting"],
    [
      "a conflict that a person resolves",
      { conflicting: true, conflictNeedsPerson: true },
      "conflict_needs_person",
    ],
    ["a usage limit", { factoryHolds: ["usage_limited"] }, "usage_limited"],
    ["the usage", { factoryHolds: ["usage_threshold"] }, "usage_threshold"],
    ["an update", { factoryHolds: ["held"] }, "held"],
    [
      "a waiting update",
      { factoryHolds: ["update_pending"] },
      "update_pending",
    ],
  ])("is held by %s", (_name, change, reason) => {
    const held: string | null = judgeCiRepair({ ...READY, ...change });

    expect(held).toBe(reason);
  });

  test("tells what a person has to solve before what the factory waits for", () => {
    expect(judgeCiRepair({ ...READY, review: "pending", approved: true })).toBe(
      "review_state_unsafe",
    );
  });
});

describe("ciFixStreak", () => {
  const FIX = {
    runId: "run",
    withdrawn: false,
    hasHumanEntry: false,
    hasCiEntry: true,
    ciFixDeclined: false,
  };
  const COMMENT = { ...FIX, hasCiEntry: false };
  const HUMAN = { ...COMMENT, hasHumanEntry: true };
  const QUEUED = { runId: null };

  test.each<[string, Parameters<typeof ciFixStreak>[0], number]>([
    ["no request", [], 0],
    ["fixes with a comment between them", [FIX, COMMENT, FIX], 2],
    ["fixes before a request of a person", [FIX, HUMAN, FIX, FIX], 1],
    ["a person who added to a fix", [{ ...FIX, hasHumanEntry: true }, FIX], 0],
    [
      "a fix that was declined next to a comment",
      [{ ...FIX, ciFixDeclined: true }, FIX],
      1,
    ],
    ["a queued fix", [{ ...FIX, ...QUEUED }, FIX], 1],
    ["a queued request of a person", [{ ...HUMAN, ...QUEUED }, FIX, FIX], 0],
    [
      "requests withdrawn before they started",
      [
        { ...FIX, ...QUEUED, withdrawn: true },
        { ...HUMAN, ...QUEUED, withdrawn: true },
        FIX,
      ],
      1,
    ],
  ])("counts %s", (_name, marks, expected) => {
    expect(ciFixStreak(marks)).toBe(expected);
  });
});

describe("judgeCiFix", () => {
  const RUN = { ended: true, pushed: true };

  test.each<[string, Partial<CiFixProgress>, CiFixOutcome | null]>([
    ["a queued fix", {}, null],
    ["a running fix", { run: { ended: false, pushed: true } }, null],
    ["a pushed fix", { run: RUN }, { state: "pushed" }],
    [
      "a push of other requests",
      { run: RUN, declined: true },
      { state: "superseded" },
    ],
    [
      "a fix without a push",
      { run: { ended: true, pushed: false } },
      { state: "gave_up", reason: "fix_not_pushed" },
    ],
    [
      "a withdrawn fix",
      { withdrawn: true },
      { state: "gave_up", reason: "fix_withdrawn" },
    ],
  ])("settles %s", (_name, change, expected) => {
    expect(
      judgeCiFix({ withdrawn: false, run: null, declined: false, ...change }),
    ).toEqual(expected);
  });
});

describe("ciDeclineReason", () => {
  const FIXABLE = {
    autoRun: true,
    failedHeadSha: SHA,
    head: SHA,
    approved: false,
    autoMerge: false,
  };

  test.each<[string, Partial<typeof FIXABLE> | object, string | undefined]>([
    ["a head that did not move", {}, undefined],
    ["auto run off", { autoRun: false }, "auto_run_off"],
    ["a moved head", { head: "b".repeat(40) }, "head_moved"],
    ["a failure without a record", { failedHeadSha: undefined }, "head_moved"],
    ["an approval", { approved: true }, "approved"],
    ["auto merge", { autoMerge: null }, "auto_merge"],
  ])("answers for %s", (_name, change, expected) => {
    const reason: string | undefined = ciDeclineReason({
      ...FIXABLE,
      ...change,
    });

    expect(reason).toBe(expected);
  });
});

describe("ciRepairActor", () => {
  test("is the factory for a failure given up while the CI runs again", () => {
    expect(
      ciRepairActor({
        state: "gave_up",
        reason: "cause_undecided",
        ciRunning: true,
      }),
    ).toBe("factory");
  });

  test("is the factory before a reason is written", () => {
    expect(ciRepairActor({ state: "detected", reason: null })).toBe("factory");
  });

  test("is the factory while it waits", () => {
    expect(ciRepairActor({ state: "detected", reason: "review_pending" })).toBe(
      "factory",
    );
  });

  test("is a person when only a person can go on", () => {
    expect(ciRepairActor({ state: "detected", reason: "auto_run_off" })).toBe(
      "person",
    );
    expect(ciRepairActor({ state: "detected", reason: "review_unsent" })).toBe(
      "person",
    );
    expect(
      ciRepairActor({ state: "detected", reason: "conflict_needs_person" }),
    ).toBe("person");
    expect(ciRepairActor({ state: "gave_up", reason: "cause_undecided" })).toBe(
      "person",
    );
  });

  test("is the factory while it fixes", () => {
    expect(ciRepairActor({ state: "fixing", reason: "auto_run_off" })).toBe(
      "factory",
    );
  });
});

describe("the values of a CI repair", () => {
  test("knows the open states", () => {
    expect(CI_REPAIR_STATES.filter(isOpenCiRepair)).toEqual([
      "detected",
      "rerun",
      "fixing",
      "gave_up",
    ]);
  });

  test("rejects values out of the lists", () => {
    expect(isCiRepairState("detected")).toBe(true);
    expect(isCiRepairState("other")).toBe(false);
    expect(isCiFailureCause("unrelated")).toBe(true);
    expect(isCiFailureCause("other")).toBe(false);
    expect(CI_REPAIR_REASONS.every(isCiRepairReason)).toBe(true);
    expect(isCiRepairReason(null)).toBe(false);
  });
});

function failure(id: number, runId: number | null = 1): CommitCheck {
  return {
    name: `job ${id}`,
    outcome: "failure",
    job: { id, runId, startedAt: null, completedAt: null },
  };
}

const PASSED: CommitCheck = { name: "lint", outcome: "success" };
const STATUS: CommitCheck = { name: "deploy", outcome: "error" };
const REFUSED: CommitCheck = {
  name: "test",
  outcome: "failure",
  jobRefused: true,
};

describe("ciRerunTargets", () => {
  test("lists the failed jobs and each of their workflow runs once", () => {
    expect(
      ciRerunTargets([failure(11), PASSED, failure(12), failure(13, 2)]),
    ).toEqual({ jobIds: [11, 12, 13], runIds: [1, 2] });
  });

  test.each<[string, readonly CommitCheck[]]>([
    ["nothing failed", [PASSED]],
    ["a failure is not a job", [failure(11), STATUS]],
    ["the run of a job is unknown", [failure(11), failure(12, null)]],
  ])("is nothing when %s", (_name, checks) => {
    expect(ciRerunTargets(checks)).toBeUndefined();
  });
});

describe("judgeCiRerun", () => {
  const AT = new Date("2026-12-20T00:00:00.000Z");
  const judge = (
    checks: readonly CommitCheck[],
    passedMs: number,
    omitted = 0,
  ) =>
    judgeCiRerun(
      { jobIds: [11, 12], at: AT },
      { checks, omitted },
      AT.getTime() + passedMs,
    );

  test.each<[string, readonly CommitCheck[]]>([
    ["a new job", [failure(13)]],
    ["a new job next to one that did not start", [failure(11), failure(13)]],
    ["a check that is not a job", [STATUS]],
  ])("tells that it failed again by %s", (_name, checks) => {
    expect(judge(checks, 0)).toBe("rerun_failed");
  });

  test.each<[string, readonly CommitCheck[], number]>([
    ["the old jobs are left", [failure(11), failure(12)], 0],
    ["the jobs cannot be told", [REFUSED], 0],
    ["the failure may be out of what was read", [PASSED], 3],
  ])(
    "waits ten minutes for a new attempt while %s",
    (_name, checks, omitted) => {
      expect(judge(checks, CI_RERUN_APPEAR_MS - 1, omitted)).toBeNull();
      expect(judge(checks, CI_RERUN_APPEAR_MS, omitted)).toBe("rerun_missing");
    },
  );

  // 前の試行のジョブ12の失敗が残ったまま、流し直したジョブ21が動いて、`startedAt` から `completedAt` まで掛かった。
  const moved = (startedMs: number | null, completedMs: number | null) => {
    const at = (ms: number | null) =>
      ms === null ? null : new Date(AT.getTime() + ms);
    const job = {
      id: 21,
      runId: 1,
      startedAt: at(startedMs),
      completedAt: at(completedMs),
    };
    return [{ ...PASSED, job }, failure(12)];
  };

  test.each<[string, readonly CommitCheck[], number]>([
    [
      "the end of a job of the new attempt",
      moved(MINUTE, 12 * MINUTE),
      12 * MINUTE,
    ],
    [
      "the start of a job whose end is unknown",
      moved(3 * MINUTE, null),
      3 * MINUTE,
    ],
    ["the rerun when the jobs ran before it", moved(-9, -5), 0],
    ["the rerun when the times are unknown", moved(null, null), 0],
  ])(
    "waits for the jobs that follow ten minutes after %s",
    (_name, checks, fromMs) => {
      expect(judge(checks, fromMs + CI_RERUN_APPEAR_MS - 1)).toBeNull();
      expect(judge(checks, fromMs + CI_RERUN_APPEAR_MS)).toBe("rerun_missing");
    },
  );

  test("leaves a pass to the sync however long it took", () => {
    expect(judge([PASSED], CI_RERUN_APPEAR_MS * 6)).toBeNull();
  });
});
