import { describe, expect, test } from "bun:test";

import {
  CI_REPAIR_REASONS,
  CI_REPAIR_STATES,
  ciRepairActor,
  type CiRepairFacts,
  isCiFailureCause,
  isCiRepairReason,
  isCiRepairState,
  isOpenCiRepair,
  judgeCiRepair,
} from "@/server/domain/ci-repair";

const SHA = "a".repeat(40);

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
  review: "settled",
  queued: false,
  conflicting: false,
  conflictNeedsPerson: false,
  factoryHolds: [],
};

describe("judgeCiRepair", () => {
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
    ["findings left", { review: "not_fixed" }, "findings_not_fixed"],
    ["unreadable records", { review: "unreadable" }, "state_unreadable"],
    ["a pending review", { review: "pending" }, "review_pending"],
    ["a review that is not sent", { review: "unsent" }, "review_unsent"],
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

describe("ciRepairActor", () => {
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
