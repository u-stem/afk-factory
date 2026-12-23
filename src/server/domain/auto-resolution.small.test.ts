import { describe, expect, test } from "bun:test";

import {
  type AutoResolutionFacts,
  judgeAutoResolution,
} from "@/server/domain/auto-resolution";

const HEAD = "a".repeat(40);

// 並べてよい事実の一式。条件を1つずつ外して、それぞれが並べるのを止めることを確かめる。
const QUEUEABLE: AutoResolutionFacts = {
  conflicting: true,
  item: { status: "in_review", kind: "feature" },
  autoRun: true,
  queued: false,
  defaultBranch: "main",
  baseRefName: "main",
  headSha: HEAD,
  pushedSha: HEAD,
  commentIntake: "active",
  lastAttempt: undefined,
  approved: false,
  autoMerge: false,
  reviewUndecided: false,
};

function judge(overrides: Partial<AutoResolutionFacts>) {
  return judgeAutoResolution({ ...QUEUEABLE, ...overrides });
}

describe("judgeAutoResolution", () => {
  test("queues when every condition holds", () => {
    expect(judge({})).toEqual({ ok: true });
  });

  test("does not queue when the pull request is not marked as conflicting", () => {
    expect(judge({ conflicting: false })).toEqual({
      ok: false,
      reason: "not_conflicting",
    });
  });

  test.each<[string, AutoResolutionFacts["item"]]>([
    ["running", { status: "running", kind: "feature" }],
    ["paused", { status: "paused", kind: "feature" }],
    ["done", { status: "done", kind: "feature" }],
  ])("does not queue for an item that is %s", (_case, item) => {
    expect(judge({ item })).toEqual({
      ok: false,
      reason: "not_change_requestable",
    });
  });

  test("does not queue for a setup item, which cannot receive a change request", () => {
    expect(judge({ item: { status: "in_review", kind: "setup" } })).toEqual({
      ok: false,
      reason: "setup_not_change_requestable",
    });
  });

  test("does not queue while auto run is off", () => {
    expect(judge({ autoRun: false })).toEqual({
      ok: false,
      reason: "auto_run_off",
    });
  });

  test("does not queue when a request is already queued", () => {
    expect(judge({ queued: true })).toEqual({
      ok: false,
      reason: "already_queued",
    });
  });

  test.each<[string, string | null]>([
    ["another branch", "release"],
    ["an unknown base", null],
  ])(
    "does not queue when the base of the pull request is %s",
    (_case, base) => {
      expect(judge({ baseRefName: base })).toEqual({
        ok: false,
        reason: "base_not_default",
      });
    },
  );

  test("does not queue when the default branch of the run is unknown", () => {
    expect(judge({ defaultBranch: null, baseRefName: null })).toEqual({
      ok: false,
      reason: "base_not_default",
    });
  });

  test.each<[string, Partial<AutoResolutionFacts>]>([
    ["a head that someone else pushed", { headSha: "b".repeat(40) }],
    ["an unknown head", { headSha: null }],
    ["no record of a push", { pushedSha: null }],
    ["neither a head nor a record", { headSha: null, pushedSha: null }],
  ])("does not queue for %s", (_case, overrides) => {
    expect(judge(overrides)).toEqual({ ok: false, reason: "head_unverified" });
  });

  // 承認済みの PR と、自動マージを頼んだ PR は、人の確認が済んでいるか、済んだものとして進む。ファクトリーが書いたマージを、確認なしで載せない。
  test.each<[string, Partial<AutoResolutionFacts>]>([
    ["is approved", { approved: true }],
    ["has an approval that cannot be read", { approved: null }],
    ["has an auto merge that is set", { autoMerge: true }],
    ["has an auto merge that cannot be read", { autoMerge: null }],
  ])("does not queue when the pull request %s", (_case, overrides) => {
    expect(judge(overrides)).toEqual({
      ok: false,
      reason: "review_state_unsafe",
    });
  });

  test("queues for a pull request that is clearly not approved and has no auto merge", () => {
    expect(judge({ approved: false, autoMerge: false })).toEqual({ ok: true });
  });

  test("does not queue when the limit of the unattended runs is reached", () => {
    expect(judge({ commentIntake: "paused_limit" })).toEqual({
      ok: false,
      reason: "limit_reached",
    });
  });

  test.each(["paused_head", "paused_overflow"] as const)(
    "does not let the intake state %s of the comments stop it",
    (commentIntake) => {
      expect(judge({ commentIntake })).toEqual({ ok: true });
    },
  );

  test("does not queue after an attempt that pushed nothing, until the factory pushes again", () => {
    expect(
      judge({ lastAttempt: { pushedSha: null, pushedSince: false } }),
    ).toEqual({ ok: false, reason: "attempt_without_push" });
  });

  test("queues again once the factory pushed after an attempt that pushed nothing", () => {
    expect(
      judge({ lastAttempt: { pushedSha: null, pushedSince: true } }),
    ).toEqual({ ok: true });
  });

  test("queues after an attempt that pushed", () => {
    expect(
      judge({ lastAttempt: { pushedSha: "c".repeat(40), pushedSince: false } }),
    ).toEqual({ ok: true });
  });

  test("does not queue while what becomes of the findings of the review is undecided", () => {
    expect(judge({ reviewUndecided: true })).toEqual({
      ok: false,
      reason: "review_undecided",
    });
  });

  test("names the undecided review last, so that it hides no other reason", () => {
    expect(
      judge({
        reviewUndecided: true,
        lastAttempt: { pushedSha: null, pushedSince: false },
      }),
    ).toEqual({ ok: false, reason: "attempt_without_push" });
  });

  test("names the first condition that fails", () => {
    expect(
      judge({ autoRun: false, queued: true, headSha: null, conflicting: true }),
    ).toEqual({ ok: false, reason: "auto_run_off" });
  });
});
