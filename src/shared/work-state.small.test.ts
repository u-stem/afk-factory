import { describe, expect, test } from "bun:test";

import { type WorkStateItem, workStateOf } from "@/shared/work-state";

function item(overrides: Partial<WorkStateItem>): WorkStateItem {
  return {
    status: "running",
    kind: "feature",
    source: "ui",
    run: null,
    turn: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    pullRequestCiFailed: false,
    factoryWait: null,
    findingFixWait: null,
    ...overrides,
  };
}

const RUN: NonNullable<WorkStateItem["run"]> = {
  phase: "implementing",
  fixCount: 0,
  result: "running",
  originRunId: null,
  pauseReason: null,
  resumeRequested: false,
};

const REVIEWED = { status: "in_review", turn: "pull_request" } as const;

describe("workStateOf", () => {
  test.each([
    ["the stage of a run", { run: RUN }, "running", "実装"],
    [
      "the number of the fix",
      { run: { ...RUN, phase: "fixing", fixCount: 1 } },
      "running",
      "直し 1/2",
    ],
    [
      "a review",
      { kind: "review", run: { ...RUN, phase: "verifying" } },
      "running",
      "レビュー",
    ],
    [
      "an audit",
      { kind: "investigation", source: "audit", run: RUN },
      "running",
      "監査",
    ],
    [
      "the fix of a pull request",
      { run: { ...RUN, originRunId: "run-1" } },
      "running",
      "修正",
    ],
    ["a run that is not read yet", {}, "running", "進行中"],
    [
      "the review of a pull request that runs",
      {
        status: "in_review",
        factoryWait: { reason: "reviewing", reviewNumber: 5 },
      },
      "running",
      "レビュー",
    ],
    [
      "the review of a pull request that waits",
      {
        status: "in_review",
        factoryWait: { reason: "review_queued", reviewNumber: 5 },
      },
      "waiting",
      "レビュー",
    ],
    [
      "the repair of a failed CI",
      {
        status: "in_review",
        factoryWait: { reason: "ci_repairing", reviewNumber: null },
      },
      "running",
      "CI の修正",
    ],
    [
      "the fix that a review waits for",
      { status: "reported", kind: "review", findingFixWait: "fix_running" },
      "running",
      "修正",
    ],
    [
      "a conflict",
      { ...REVIEWED, pullRequestConflicting: true },
      "conflict",
      "衝突",
    ],
    [
      "a CI that the person has to look at",
      { ...REVIEWED, pullRequestCiFailed: true },
      "failed",
      "CI の失敗",
    ],
    [
      "a fix that failed",
      { ...REVIEWED, run: { ...RUN, result: "failed", originRunId: "run-1" } },
      "failed",
      "修正の失敗",
    ],
    [
      "a fix that the person has to let start",
      { ...REVIEWED, changeRequestQueued: true, pullRequestConflicting: true },
      "waiting",
      "修正",
    ],
    [
      "a question",
      { status: "awaiting_input", turn: "question" },
      "question",
      "入力待ち",
    ],
    ["an answered question", { status: "awaiting_input" }, "waiting", "続き"],
    ["a failure", { status: "failed", turn: "failure" }, "failed", "失敗"],
    [
      "a stop that the factory gave up on",
      {
        status: "paused",
        turn: "failure",
        run: { ...RUN, pauseReason: "factory_stopped" },
      },
      "paused",
      "一時停止",
    ],
    [
      "a pause of the person",
      { status: "paused", run: { ...RUN, pauseReason: "user" } },
      "paused",
      "一時停止",
    ],
    [
      "a pause that goes on by itself",
      { status: "paused", run: { ...RUN, pauseReason: "usage_limit" } },
      "waiting",
      "再開",
    ],
    [
      "a resume that was asked for",
      {
        status: "paused",
        run: { ...RUN, pauseReason: "user", resumeRequested: true },
      },
      "waiting",
      "再開",
    ],
    [
      "the CI after the merge",
      { status: "merge_checking" },
      "waiting",
      "マージ後の CI",
    ],
    ["an item on hold", { status: "on_hold" }, "held", "保留"],
  ] as const)("tells %s", (_, overrides, mark, label) => {
    expect(workStateOf(item(overrides), { fixLimit: 2 })).toEqual({
      mark,
      label,
    });
  });

  test.each([
    ["a pull request that is ready to be read", REVIEWED],
    [
      "a result that is ready to be read",
      { status: "reported", turn: "report" },
    ],
    [
      "a document that waits for the approval",
      {
        status: "paused",
        turn: "approval",
        run: { ...RUN, pauseReason: "design_review" },
      },
    ],
    [
      "a CI after the merge that failed",
      { status: "merge_checking", turn: "post_merge" },
    ],
    ["a parent that waits for its sub-items", { status: "awaiting_children" }],
    ["an item that has not started", { status: "todo" }],
  ] as const)("says nothing about %s", (_, overrides) => {
    expect(workStateOf(item(overrides))).toBeUndefined();
  });

  test.each([
    ["a review", { kind: "review" }, "レビューの結果"],
    ["an audit", { kind: "investigation", source: "audit" }, "監査の結果"],
  ] as const)(
    "names the result of %s in the row of another item",
    (_, overrides, label) => {
      const reported = item({
        ...overrides,
        status: "reported",
        turn: "report",
      });

      expect(workStateOf(reported, { attached: true })).toEqual({
        mark: "report",
        label,
      });
    },
  );

  test.each([[true], [false]])(
    "tells that a review without findings waits for its post (attached: %p)",
    (attached) => {
      const review = item({ kind: "review", status: "reported" });

      expect(workStateOf(review, { attached })).toEqual({
        mark: "waiting",
        label: "レビューの投稿",
      });
    },
  );

  test.each([
    [
      "an answered question",
      { status: "awaiting_input", inputState: "queued" },
      "続き",
    ],
    [
      "the limit of the usage",
      { status: "paused", run: { ...RUN, pauseReason: "usage_limit" } },
      "再開",
    ],
  ] as const)(
    "tells %s from a server that does not tell the turn",
    (_, overrides, label) => {
      expect(workStateOf({ ...item(overrides), turn: undefined })).toEqual({
        mark: "waiting",
        label,
      });
    },
  );

  test("names the review that failed in the row of another item", () => {
    const failed = item({ kind: "review", status: "failed", turn: "failure" });

    expect(workStateOf(failed, { attached: true })).toEqual({
      mark: "failed",
      label: "レビューの失敗",
    });
  });

  test.each([
    ["runs", { status: "running", run: RUN }, "running"],
    ["is queued", { status: "todo" }, "waiting"],
  ] as const)(
    "names the audit that %s in the row of another item",
    (_, overrides, mark) => {
      const audit = item({
        kind: "investigation",
        source: "audit",
        ...overrides,
      });

      expect(workStateOf(audit, { attached: true })).toEqual({
        mark,
        label: "監査",
      });
    },
  );
});
