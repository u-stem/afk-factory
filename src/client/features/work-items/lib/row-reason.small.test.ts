import { describe, expect, test } from "bun:test";

import {
  type RowReasonItem,
  rowReasonOf,
} from "@/client/features/work-items/lib/row-reason";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");

const RUN: NonNullable<RowReasonItem["run"]> = {
  phase: "implementing",
  fixCount: 0,
  result: "succeeded",
  failureKind: null,
  limitStop: null,
  startedAt: "2026-12-21T00:00:00.000Z",
  prNumber: 34,
  prUrl: "https://github.com/acme/store/pull/34",
  pauseReason: null,
  resumeRequested: false,
  activeMs: 480_000,
  pausedMs: 0,
  resumesAt: null,
  stopResume: "none",
  originRunId: null,
};

function item(overrides: Partial<RowReasonItem>): RowReasonItem {
  return {
    status: "in_review",
    kind: "feature",
    run: RUN,
    startBlocker: null,
    startAfter: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    pullRequestCiFailed: false,
    inputState: null,
    ...overrides,
  };
}

const reason = (overrides: Partial<RowReasonItem>) =>
  rowReasonOf(item(overrides), NOW, "Asia/Tokyo");

describe("rowReasonOf", () => {
  test.each([
    ["a pull request to look at", {}],
    ["a conflict", { pullRequestConflicting: true }],
    [
      "a review of the pull request",
      { factoryWait: { reason: "reviewing", reviewNumber: 125 } },
    ],
    ["a result", { status: "reported" }],
    [
      "a running item",
      { status: "running", run: { ...RUN, result: "running" } },
    ],
    ["a CI that runs after the merge", { status: "merge_checking" }],
    ["an item that waits for its turn", { status: "todo", run: null }],
    [
      "an answered question",
      { status: "awaiting_input", inputState: "queued" },
    ],
    [
      "a resume that was asked for",
      { status: "paused", run: { ...RUN, resumeRequested: true } },
    ],
    ["a parent whose sub-items are not known", { status: "awaiting_children" }],
  ] as const)(
    "says nothing that the state says already (%s)",
    (_, overrides) => {
      expect(reason(overrides)).toEqual({ text: undefined, starts: undefined });
    },
  );

  test.each([
    [
      "the limit that keeps a fix from starting",
      { factoryWait: { reason: "fix_usage_limit", reviewNumber: 125 } },
      expect.stringContaining("利用の上限"),
    ],
    [
      "the limit that a review waits for",
      { status: "reported", findingFixWait: "fix_usage_limit" },
      expect.stringContaining("利用の上限"),
    ],
    [
      "the failure of a run",
      {
        status: "failed",
        run: { ...RUN, result: "failed", failureKind: "checks_failed" },
      },
      "検証が通りませんでした",
    ],
    [
      "the CI that failed after the merge",
      { status: "merge_checking", postMergeProblem: "ci_failed" },
      expect.stringContaining("CI が失敗しました"),
    ],
    [
      "the stage where the person stopped the work",
      { status: "paused", run: { ...RUN, pauseReason: "user" } },
      "実装",
    ],
    [
      "why the work that the person stopped cannot go on",
      {
        status: "paused",
        run: { ...RUN, pauseReason: "user" },
        startBlocker: "archived",
      },
      "リポジトリがアーカイブされています",
    ],
    [
      "why a parent waits for the person",
      {
        status: "awaiting_children",
        childrenProgress: { done: 1, total: 2, stalled: true, trashed: false },
      },
      "失敗か中止のサブタスクがあるため、自動では完了にしません",
    ],
  ] as const)("tells %s", (_, overrides, text) => {
    expect(reason(overrides).text).toEqual(text);
  });

  test("leaves the change of the Issue to the row", () => {
    expect(reason({ issueChanged: true }).text).toBeUndefined();
  });

  test("keeps the start time apart from the reason", () => {
    expect(
      reason({
        status: "todo",
        startBlocker: "no_product",
        startAfter: "2026-12-24T08:00:00.000Z",
      }),
    ).toEqual({
      text: "プロダクトを選んでください",
      starts: "12月24日 17:00 から",
    });
  });

  test("tells only the start time of an item that waits for it", () => {
    expect(
      reason({
        status: "todo",
        startBlocker: "scheduled",
        startAfter: "2026-12-24T08:00:00.000Z",
      }),
    ).toEqual({ text: undefined, starts: "12月24日 17:00 から" });
  });
});
