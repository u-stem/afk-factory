import { describe, expect, test } from "bun:test";

import {
  combinations,
  expectForEvery,
} from "@tools/test-support/property.test-support";

import {
  DECISION_PAUSE_REASONS as SERVER_DECISION_PAUSE_REASONS,
  FAILURE_KINDS as SERVER_FAILURE_KINDS,
  PAUSE_REASONS,
  STOP_RESUME_STATES,
} from "@/server/domain/run";
import { WORK_ITEM_STATUSES } from "@/server/domain/work-item";
import type {
  EntryReplyKind,
  FailureKind,
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
} from "@/shared/api-types";
import type { FactoryWait } from "@/shared/finding-fix-text";
import {
  RUN_LIMIT_PLACE_TEXT,
  STAGE_LIMIT_PLACE_TEXT,
} from "@/shared/limit-place-text";
import { DECISION_PAUSE_TEXTS } from "@/shared/run-failure-text";
import {
  attemptText,
  AUDIT_CLEAN_DONE_TEXT,
  AUDIT_RECORDED_DONE_TEXT,
  bandShowsStopReason,
  changeRequestWaitText,
  confidenceLabelText,
  CONFIRMED_OVER_MCP_DONE_TEXT,
  continuationHoldOf,
  type ContinuationWait,
  continuationWaitText,
  doneReasonText,
  FAILURE_LABELS,
  hasStallReason,
  isRevisionRun,
  ISSUE_CLOSED_CANCEL_TEXT,
  ISSUE_CLOSED_TEXT,
  ISSUE_CLOSING_TEXT,
  ISSUE_LEFT_OPEN_TEXT,
  ISSUE_NOT_CLOSED_TEXT,
  issueDecidedText,
  NO_CHANGE_DONE_TEXT,
  NO_CHANGE_OVER_MCP_DONE_TEXT,
  phaseText,
  PR_CLOSED_CANCEL_TEXT,
  PR_CLOSED_DONE_TEXT,
  PR_MERGED_DONE_TEXT,
  PR_TAKEN_CANCEL_TEXT,
  progressNoteOf,
  REPLY_KIND_LABELS,
  REREVIEW_FIX_PENDING_TEXT,
  REREVIEW_KEPT_TEXT,
  REREVIEW_RELABEL_PENDING_TEXT,
  REREVIEW_REPLY_PENDING_TEXT,
  rereviewPendingText,
  REVIEW_CLEAN_DONE_TEXT,
  REVIEW_NITS_FIXED_DONE_TEXT,
  REVISION_MARK,
  revisionMarkOf,
  revisionNoticeText,
  revisionStateOf,
  rowNoteOf,
  RUN_RESULT_LABELS,
  runResultLabelOf,
  stallBandTextOf,
  stallReasonText,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";

const RUN: WorkItemRunSummary = {
  phase: "implementing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  limitStop: null,
  startedAt: "2026-12-04T01:00:00.000Z",
  prNumber: null,
  prUrl: null,
  pauseReason: null,
  resumeRequested: false,
  activeMs: 0,
  pausedMs: 0,
  resumesAt: null,
  stopResume: "none",
  originRunId: null,
};

// 時刻は、実行する場所の時間帯で組み立てる。書き出す文字も同じ時間帯のものなので、どの時間帯でも同じ結果になる。
const NOW_MS = new Date(2026, 11, 4, 8, 30).getTime();

function item(
  status: WorkItemStatus,
  overrides: Partial<
    Pick<
      WorkItemSummary,
      | "run"
      | "startBlocker"
      | "changeRequestQueued"
      | "pullRequestConflicting"
      | "inputState"
      | "continuationWait"
    >
  > = {},
): Pick<
  WorkItemSummary,
  | "status"
  | "run"
  | "startBlocker"
  | "changeRequestQueued"
  | "pullRequestConflicting"
  | "inputState"
  | "continuationWait"
> {
  return {
    status,
    run: null,
    startBlocker: null,
    changeRequestQueued: false,
    pullRequestConflicting: false,
    inputState: null,
    continuationWait: null,
    ...overrides,
  };
}

describe("phaseText", () => {
  test.each([
    ["preparing", "準備"],
    ["implementing", "実装"],
    ["verifying", "検証"],
    ["publishing", "PR"],
    ["reporting", "報告"],
  ] as const)("names the phase (%s)", (phase, expected) => {
    expect(phaseText(phase, 0, 2)).toBe(expected);
  });

  test.each([
    ["preparing", "準備"],
    ["implementing", "調査"],
    ["reporting", "報告"],
  ] as const)("names the phase of an investigation (%s)", (phase, expected) => {
    expect(phaseText(phase, 0, 2, "investigation")).toBe(expected);
  });

  test.each([
    ["preparing", "準備"],
    ["implementing", "レビュー"],
    ["verifying", "レビュー"],
    ["reporting", "報告"],
  ] as const)("names the phase of a review (%s)", (phase, expected) => {
    expect(phaseText(phase, 0, 2, "review")).toBe(expected);
  });

  test("keeps the name of the implementation for the other kinds", () => {
    expect(phaseText("implementing", 0, 2, "feature")).toBe("実装");
  });

  test("adds the count and the limit while fixing", () => {
    expect(phaseText("fixing", 1, 2)).toBe("直し 1/2");
  });

  test("adds only the count while fixing when the limit is unknown", () => {
    expect(phaseText("fixing", 1, undefined)).toBe("直し 1");
  });

  test("leaves out the count while fixing before any counted fix", () => {
    expect(phaseText("fixing", 0, 2)).toBe("直し");
  });

  test("leaves out the count while fixing before any counted fix when the limit is unknown", () => {
    expect(phaseText("fixing", 0, undefined)).toBe("直し");
  });
});

describe("RUN_RESULT_LABELS", () => {
  test.each([
    ["running", "進行中"],
    ["succeeded", "成功"],
    ["failed", "失敗"],
    ["paused", "一時停止"],
    ["canceled", "中止"],
  ] as const)("names the result (%s)", (result, expected) => {
    expect(RUN_RESULT_LABELS[result]).toBe(expected);
  });
});

describe("runResultLabelOf", () => {
  test.each(["unanswered", "queued", "continued", "closed"] as const)(
    "calls a failed run with a %s request a stop",
    (state) => {
      expect(
        runResultLabelOf({
          result: "failed",
          pauseReason: null,
          inputRequest: { id: "s", state, hasAgentMessage: true },
          requirementsRedone: false,
          designRedone: false,
        }),
      ).toBe("中断");
    },
  );

  test("keeps the failure of a failed run that did not stop", () => {
    expect(
      runResultLabelOf({
        result: "failed",
        pauseReason: null,
        inputRequest: null,
        requirementsRedone: false,
        designRedone: false,
      }),
    ).toBe("失敗");
  });

  test.each([
    ["running", "進行中"],
    ["paused", "一時停止"],
    ["succeeded", "成功"],
    ["canceled", "中止"],
  ] as const)(
    "keeps the result of a run that is not failed even with a request (%s)",
    (result, expected) => {
      expect(
        runResultLabelOf({
          result,
          pauseReason: null,
          inputRequest: { id: "s", state: "unanswered", hasAgentMessage: true },
          requirementsRedone: false,
          designRedone: false,
        }),
      ).toBe(expected);
    },
  );

  test.each([
    ["running", "進行中"],
    ["paused", "一時停止"],
    ["succeeded", "成功"],
    ["canceled", "中止"],
  ] as const)(
    "keeps the result of a run that did not stop (%s)",
    (result, expected) => {
      expect(
        runResultLabelOf({
          result,
          pauseReason: null,
          inputRequest: null,
          requirementsRedone: false,
          designRedone: false,
        }),
      ).toBe(expected);
    },
  );

  test("calls a canceled run that ended for a redo of its design a redo", () => {
    expect(
      runResultLabelOf({
        result: "canceled",
        pauseReason: null,
        inputRequest: null,
        requirementsRedone: false,
        designRedone: true,
      }),
    ).toBe("設計をやり直し");
  });

  test("calls a canceled run that ended for a redo of its requirements a redo", () => {
    expect(
      runResultLabelOf({
        result: "canceled",
        pauseReason: null,
        inputRequest: null,
        requirementsRedone: true,
        designRedone: false,
      }),
    ).toBe("要件をやり直し");
  });

  test("keeps the result of a run that is not canceled even with the mark of a redo", () => {
    expect(
      runResultLabelOf({
        result: "paused",
        pauseReason: null,
        inputRequest: null,
        requirementsRedone: false,
        designRedone: true,
      }),
    ).toBe("一時停止");
  });

  test("calls a run that waits for the design to be confirmed the same as its item", () => {
    expect(
      runResultLabelOf({
        result: "paused",
        pauseReason: "design_review",
        inputRequest: null,
        requirementsRedone: false,
        designRedone: false,
      }),
    ).toBe("確認待ち");
  });

  test("does not call a run that goes on after the confirmation a wait", () => {
    expect(
      runResultLabelOf({
        result: "running",
        pauseReason: "design_review",
        inputRequest: null,
        requirementsRedone: false,
        designRedone: false,
      }),
    ).toBe("進行中");
  });
});

describe("rowNoteOf for an item with a start time", () => {
  const LATER = "2026-12-24T08:00:00.000Z";
  const BEFORE = Date.parse("2026-12-22T00:00:00.000Z");
  const waiting = {
    ...item("todo"),
    startBlocker: "scheduled",
    startAfter: LATER,
  } as const;

  test("shows only the time while the item waits for it", () => {
    expect(rowNoteOf(waiting, 3, BEFORE, "Asia/Tokyo")).toEqual({
      kind: "text",
      text: "12月24日 17:00 から",
    });
  });

  test("puts the time next to another reason", () => {
    expect(
      rowNoteOf(
        { ...waiting, startBlocker: "no_product" },
        3,
        BEFORE,
        "Asia/Tokyo",
      ),
    ).toMatchObject({ kind: "text", starts: "12月24日 17:00 から" });
  });

  test("shows the time of an item on hold", () => {
    expect(
      rowNoteOf(
        { ...item("on_hold"), startAfter: LATER },
        3,
        BEFORE,
        "Asia/Tokyo",
      ),
    ).toEqual({ kind: "text", text: "12月24日 17:00 から" });
  });

  test("shows nothing once the time came, before the list is loaded again", () => {
    expect(rowNoteOf(waiting, 3, Date.parse(LATER))).toBeUndefined();
  });
});

describe("rowNoteOf", () => {
  test("shows how many children of a split item are done", () => {
    const parent = {
      ...item("awaiting_children"),
      childrenProgress: { done: 2, total: 4, stalled: false, trashed: false },
    };

    expect([
      rowNoteOf(parent, 3, NOW_MS),
      rowNoteOf(item("awaiting_children"), 3, NOW_MS),
    ]).toEqual([{ kind: "text", text: "サブタスク 2 / 4 完了" }, undefined]);
  });

  test("shows the phase and the start of a running item", () => {
    const running = item("running", {
      run: { ...RUN, phase: "fixing", fixCount: 2 },
    });

    expect(rowNoteOf(running, 3, NOW_MS)).toEqual({
      kind: "progress",
      revision: false,
      phase: "直し 2/3",
      activeSinceMs: Date.parse(RUN.startedAt),
    });
  });

  test("starts the time of a resumed run after its pauses", () => {
    expect(
      rowNoteOf(
        item("running", { run: { ...RUN, pausedMs: 60_000 } }),
        2,
        NOW_MS,
      ),
    ).toMatchObject({ activeSinceMs: Date.parse(RUN.startedAt) + 60_000 });
  });

  test("links the pull request of an item in review", () => {
    const inReview = item("in_review", {
      run: {
        ...RUN,
        result: "succeeded",
        prNumber: 34,
        prUrl: "https://github.com/example/repo/pull/34",
      },
    });

    expect(rowNoteOf(inReview, 2, NOW_MS)).toEqual({
      kind: "pull_request",
      text: "PR #34",
      url: "https://github.com/example/repo/pull/34",
    });
  });

  describe("an item in review with a change request", () => {
    test("adds that a request waiting to resolve the conflict waits, as a queued one does", () => {
      const waiting = {
        ...item("in_review", {
          run: {
            ...RUN,
            result: "succeeded" as const,
            prNumber: 34,
            prUrl: "https://github.com/example/repo/pull/34",
          },
          changeRequestQueued: true,
          pullRequestConflicting: true,
          inputState: null,
        }),
        changeRequestWait: "resolution" as const,
      };

      expect(rowNoteOf(waiting, 2, NOW_MS)).toMatchObject({
        after: "修正待ち",
      });
    });

    const REVIEWED = {
      ...RUN,
      result: "succeeded" as const,
      prNumber: 34,
      prUrl: "https://github.com/example/repo/pull/34",
    };

    test("adds that a queued request waits after the pull request", () => {
      const queued = item("in_review", {
        run: REVIEWED,
        changeRequestQueued: true,
      });

      expect(rowNoteOf(queued, 2, NOW_MS)).toMatchObject({
        kind: "pull_request",
        text: "PR #34",
        after: "修正待ち",
      });
    });

    test("adds that the latest revision failed after the pull request", () => {
      const failedRevision = item("in_review", {
        run: { ...REVIEWED, result: "failed", originRunId: "run-0" },
      });

      expect(rowNoteOf(failedRevision, 2, NOW_MS)).toMatchObject({
        kind: "pull_request",
        after: "修正できませんでした",
      });
    });

    test("adds nothing after a canceled revision", () => {
      const canceledRevision = item("in_review", {
        run: { ...REVIEWED, result: "canceled", originRunId: "run-0" },
      });

      expect(rowNoteOf(canceledRevision, 2, NOW_MS)).toEqual({
        kind: "pull_request",
        text: "PR #34",
        url: "https://github.com/example/repo/pull/34",
      });
    });

    test("adds nothing without a pull request", () => {
      const withoutPullRequest = item("in_review", {
        run: { ...REVIEWED, prNumber: null },
        changeRequestQueued: true,
      });

      expect(rowNoteOf(withoutPullRequest, 2, NOW_MS)).toBeUndefined();
    });

    test("adds that the pull request conflicts after the pull request", () => {
      const conflicting = item("in_review", {
        run: REVIEWED,
        pullRequestConflicting: true,
      });

      expect(rowNoteOf(conflicting, 2, NOW_MS)).toEqual({
        kind: "pull_request",
        text: "PR #34",
        url: "https://github.com/example/repo/pull/34",
        after: "衝突しています",
      });
    });

    test("says that a queued request waits before that the pull request conflicts", () => {
      const queued = item("in_review", {
        run: REVIEWED,
        changeRequestQueued: true,
        pullRequestConflicting: true,
        inputState: null,
      });

      expect(rowNoteOf(queued, 2, NOW_MS)).toMatchObject({
        after: "修正待ち",
      });
    });

    test("says that the pull request conflicts before that the latest revision failed", () => {
      const conflicting = item("in_review", {
        run: { ...REVIEWED, result: "failed", originRunId: "run-0" },
        pullRequestConflicting: true,
      });

      expect(rowNoteOf(conflicting, 2, NOW_MS)).toMatchObject({
        after: "衝突しています",
      });
    });

    test("says that the pull request conflicts after a canceled revision", () => {
      const conflicting = item("in_review", {
        run: { ...REVIEWED, result: "canceled", originRunId: "run-0" },
        pullRequestConflicting: true,
      });

      expect(rowNoteOf(conflicting, 2, NOW_MS)).toMatchObject({
        after: "衝突しています",
      });
    });

    test("adds that the CI of the pull request failed after the pull request", () => {
      const failedCi = {
        ...item("in_review", { run: REVIEWED }),
        pullRequestCiFailed: true,
      };

      expect(rowNoteOf(failedCi, 2, NOW_MS)).toEqual({
        kind: "pull_request",
        text: "PR #34",
        url: "https://github.com/example/repo/pull/34",
        after: "CI が失敗しています",
      });
    });

    test.each([
      [
        "a queued request",
        { changeRequestQueued: true, pullRequestConflicting: true },
        "修正待ち",
      ],
      ["a conflict", { pullRequestConflicting: true }, "衝突しています"],
    ] as const)(
      "says %s before that the CI failed",
      (_case, overrides, after) => {
        const failedCi = {
          ...item("in_review", { run: REVIEWED, ...overrides }),
          pullRequestCiFailed: true,
        };

        expect(rowNoteOf(failedCi, 2, NOW_MS)).toMatchObject({ after });
      },
    );

    test("says that the CI failed before that the latest revision failed", () => {
      const failedCi = {
        ...item("in_review", {
          run: { ...REVIEWED, result: "failed", originRunId: "run-0" },
        }),
        pullRequestCiFailed: true,
      };

      expect(rowNoteOf(failedCi, 2, NOW_MS)).toMatchObject({
        after: "CI が失敗しています",
      });
    });
  });

  test("says that the result of a reported investigation is out", () => {
    const reported = item("reported", { run: { ...RUN, result: "succeeded" } });

    expect(rowNoteOf(reported, 2, NOW_MS)).toEqual({
      kind: "text",
      text: "調査の結果が出ました",
    });
  });

  test("says that the result of a reported review is out", () => {
    const reported = {
      ...item("reported", { run: { ...RUN, result: "succeeded" } }),
      kind: "review" as const,
    };

    expect(rowNoteOf(reported, 2, NOW_MS)).toEqual({
      kind: "text",
      text: "レビューの結果が出ました",
    });
  });

  test.each([
    ["fix_queued", "指摘の修正を待っています"],
    ["fix_running", "指摘を直しています"],
    ["rereview_pending", "再レビューを待っています"],
  ] as const)(
    "tells what a reported review waits for instead of the result (%s)",
    (findingFixWait, text) => {
      const waiting = {
        ...item("reported", { run: { ...RUN, result: "succeeded" } }),
        kind: "review" as const,
        findingFixWait,
      };

      expect(rowNoteOf(waiting, 2, NOW_MS)).toEqual({ kind: "text", text });
    },
  );

  test.each([
    ["handoff_pending", "指摘を AFK-125 の修正に渡すのを待っています"],
    ["fix_queued", "AFK-125 の修正を待っています"],
    ["fix_update_hold", "AFK-125 の修正を待っています"],
    ["fix_update_pending", "AFK-125 の修正を待っています"],
    ["fix_running", "AFK-125 で指摘を直しています"],
    ["rereview_pending", "再レビューを待っています"],
    ["fix_usage_threshold", "利用の枠の残りを取っておくため、待っています"],
    ["fix_usage_limit", "利用の上限に達しました"],
  ] as const)(
    "tells the origin item that a reported review waits for (%s)",
    (findingFixWait, text) => {
      const waiting = {
        ...item("reported", { run: { ...RUN, result: "succeeded" } }),
        kind: "review" as const,
        findingFixWait,
        findingFixOrigin: { number: 125 },
      };

      expect(rowNoteOf(waiting, 2, NOW_MS)).toEqual({ kind: "text", text });
    },
  );

  test.each([undefined, null])(
    "keeps the text without a number when the origin item is unknown (%p)",
    (findingFixOrigin) => {
      const waiting = {
        ...item("reported", { run: { ...RUN, result: "succeeded" } }),
        kind: "review" as const,
        findingFixWait: "handoff_pending" as const,
        findingFixOrigin,
      };

      expect(rowNoteOf(waiting, 2, NOW_MS)).toEqual({
        kind: "text",
        text: "指摘を修正に渡すのを待っています",
      });
    },
  );

  // 確認待ちの PR のタスク。最後の実行は、PR を作って成功した。
  const pullRequest = (overrides: {
    readonly stage: FactoryWait["reason"];
    readonly changeRequestQueued?: boolean;
    readonly result?: "succeeded" | "failed";
  }) => ({
    ...item("in_review", {
      run: {
        ...RUN,
        result: overrides.result ?? "succeeded",
        originRunId: overrides.result === "failed" ? "run-0" : null,
        prNumber: 34,
        prUrl: "https://github.com/acme/web/pull/34",
      },
    }),
    changeRequestQueued: overrides.changeRequestQueued ?? false,
    factoryWait:
      overrides.stage === "change_request_queued" ||
      overrides.stage === "ci_repairing"
        ? { reason: overrides.stage, reviewNumber: null }
        : { reason: overrides.stage, reviewNumber: 125 },
  });

  test.each([
    ["review_queued", "AFK-125 のレビューを待っています"],
    ["reviewing", "AFK-125 でレビューしています"],
    ["handoff_pending", "AFK-125 の指摘を修正に渡すのを待っています"],
    ["fix_queued", "指摘の修正を待っています"],
    ["fix_update_hold", "指摘の修正を待っています"],
    ["fix_update_pending", "指摘の修正を待っています"],
    ["fix_usage_threshold", "利用の枠の残りを取っておくため、待っています"],
    ["fix_usage_limit", "利用の上限に達しました"],
    ["fix_running", "指摘を直しています"],
    ["rereview_pending", "AFK-125 の再レビューを待っています"],
    ["rereview_undecided", "AFK-125 の再レビューを待っています"],
    ["handoff_undecided", "AFK-125 の指摘を修正に渡すのを待っています"],
    ["review_blocked", "AFK-125 のレビューを待っています"],
    ["review_paused", "AFK-125 のレビューの再開を待っています"],
    ["review_awaiting_input", "AFK-125 のレビューの続きを待っています"],
    ["review_post_pending", "AFK-125 のレビューの投稿を待っています"],
    ["change_request_queued", "修正待ち"],
    ["ci_repairing", "失敗した CI に対応しています"],
  ] as const)(
    "tells what a pull request waits for after its number (%s)",
    (stage, after) => {
      expect(rowNoteOf(pullRequest({ stage }), 2, NOW_MS)).toEqual({
        kind: "pull_request",
        text: "PR #34",
        url: "https://github.com/acme/web/pull/34",
        after,
      });
    },
  );

  test.each([
    ["review_queued", "修正待ち"],
    ["reviewing", "修正待ち"],
    ["handoff_pending", "修正待ち"],
    ["rereview_pending", "修正待ち"],
    ["review_paused", "修正待ち"],
    ["change_request_queued", "修正待ち"],
    ["fix_queued", "指摘の修正を待っています"],
    ["fix_update_hold", "指摘の修正を待っています"],
    ["fix_update_pending", "指摘の修正を待っています"],
    ["fix_usage_limit", "利用の上限に達しました"],
  ] as const)(
    "adds only one text while a request is queued (%s)",
    (stage, after) => {
      const note = rowNoteOf(
        pullRequest({ stage, changeRequestQueued: true }),
        2,
        NOW_MS,
      );

      expect(note).toMatchObject({ after });
    },
  );

  test("tells the review wait instead of the failed fix", () => {
    const note = rowNoteOf(
      pullRequest({ stage: "reviewing", result: "failed" }),
      2,
      NOW_MS,
    );

    expect(note).toMatchObject({ after: "AFK-125 でレビューしています" });
  });

  // 注意が必要な変更を含む、確認待ちの PR のタスク。
  const cautionedPullRequest = (overrides: Partial<WorkItemSummary> = {}) => ({
    ...item("in_review", {
      run: {
        ...RUN,
        result: "succeeded",
        prNumber: 34,
        prUrl: "https://github.com/acme/web/pull/34",
      },
    }),
    factoryWait: null,
    cautioned: true,
    ...overrides,
  });

  test("tells that a pull request that the user looks at needs caution", () => {
    expect(rowNoteOf(cautionedPullRequest(), 2, NOW_MS)).toEqual({
      kind: "pull_request",
      text: "PR #34",
      url: "https://github.com/acme/web/pull/34",
      caution: "注意が必要な変更あり",
    });
  });

  test("keeps the other text beside the caution", () => {
    const note = rowNoteOf(
      cautionedPullRequest({ pullRequestConflicting: true }),
      2,
      NOW_MS,
    );

    expect(note).toMatchObject({
      caution: "注意が必要な変更あり",
      after: "衝突しています",
    });
  });

  test("says nothing of a pull request that needs no caution", () => {
    expect(
      rowNoteOf(cautionedPullRequest({ cautioned: false }), 2, NOW_MS),
    ).not.toHaveProperty("caution");
  });

  test("says nothing of the caution while the pull request waits for its review", () => {
    const note = rowNoteOf(
      cautionedPullRequest({
        factoryWait: { reason: "reviewing", reviewNumber: 125 },
      }),
      2,
      NOW_MS,
    );

    expect(note).not.toHaveProperty("caution");
  });

  test("says nothing of the caution of an item that waits for the CI after the merge", () => {
    const note = rowNoteOf(
      cautionedPullRequest({ status: "merge_checking" }),
      2,
      NOW_MS,
    );

    expect(note).not.toHaveProperty("caution");
  });

  test("says that the result is out for a reported review that waits for nothing", () => {
    const settled = {
      ...item("reported", { run: { ...RUN, result: "succeeded" } }),
      kind: "review" as const,
      findingFixWait: null,
    };

    expect(rowNoteOf(settled, 2, NOW_MS)).toEqual({
      kind: "text",
      text: "レビューの結果が出ました",
    });
  });

  test("adds nothing to an item that is done", () => {
    const done = item("done", { run: { ...RUN, result: "succeeded" } });

    expect(rowNoteOf(done, 2, NOW_MS)).toBeUndefined();
  });

  test("puts the revision mark before the phase of a running revision", () => {
    const revising = item("running", {
      run: { ...RUN, originRunId: "run-0" },
    });

    expect(rowNoteOf(revising, 2, NOW_MS)).toMatchObject({
      kind: "progress",
      revision: true,
    });
  });

  test.each([
    ["setup_failed", "準備のコマンドが通りませんでした"],
    ["checks_failed", "検証が通りませんでした"],
    ["missing_trailer", "署名のないコミットが残りました"],
    ["no_commits", "エージェントが何もコミットしませんでした"],
    ["time_exceeded", "時間の上限に達しました"],
    ["budget_exceeded", "金額の上限に達しました"],
    ["extension_mismatch", "拡張に食い違いがありました"],
    ["agent_error", "エージェントが異常終了しました"],
    ["leak_found", "push する変更に秘密の値が見つかりました"],
    ["leak_scan_failed", "秘密の値の走査ができませんでした"],
    [
      "publish_failed",
      "push か PR の作成が通らないか、作業のフォルダを元に戻せませんでした",
    ],
    ["worktree_missing", "再開できる作業のフォルダがありませんでした"],
    [
      "branch_diverged",
      "PR のブランチが作業を始めたコミットを含まなくなったか、origin からなくなりました",
    ],
    [
      "head_changed",
      "PR にファクトリーの知らないコミットがあるため、自動の修正を始めませんでした",
    ],
    ["no_result", "調査かレビューの結果をエージェントが書きませんでした"],
  ] as const)("tells why a failed item failed (%s)", (failureKind, text) => {
    const failed = item("failed", {
      run: { ...RUN, result: "failed", failureKind },
    });

    expect(rowNoteOf(failed, 2, NOW_MS)).toEqual({ kind: "text", text });
  });

  test.each([
    ["no_product", "プロダクトを選んでください"],
    ["no_repository", "プロダクトにリポジトリがありません"],
    ["repository_not_chosen", "リポジトリを選んでください"],
    ["missing_config", ".afktory/config.json がありません"],
    ["invalid_config", ".afktory/config.json の形が正しくありません"],
    ["not_found", "リポジトリが見つかりません"],
    ["owner_outside", "リポジトリがあなたか所属する組織の下にありません"],
    ["no_push", "リポジトリに push できません"],
    ["archived", "リポジトリがアーカイブされています"],
  ] as const)(
    "tells why the factory cannot start a todo item (%s)",
    (startBlocker, text) => {
      const blocked = item("todo", { startBlocker });

      expect(rowNoteOf(blocked, 2, NOW_MS)).toEqual({ kind: "text", text });
    },
  );

  test.each([
    ["a todo item the factory can start", item("todo")],
    ["an on-hold item", item("on_hold")],
    ["a running item without a run", item("running")],
    ["an item in review without a run", item("in_review")],
    [
      "an item in review without a pull request number",
      item("in_review", {
        run: { ...RUN, prUrl: "https://github.com/example/repo/pull/34" },
      }),
    ],
    [
      "an item in review without a pull request URL",
      item("in_review", { run: { ...RUN, prNumber: 34 } }),
    ],
    ["a failed item without a run", item("failed")],
    ["a failed item without a failure kind", item("failed", { run: RUN })],
    ["a done item without a pull request", item("done", { run: RUN })],
    [
      "a done item with a pull request",
      item("done", {
        run: {
          ...RUN,
          result: "succeeded",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      }),
    ],
    [
      "a canceled item with a pull request",
      item("canceled", {
        run: {
          ...RUN,
          result: "canceled",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      }),
    ],
    ["a canceled item without a run", item("canceled")],
  ])("adds nothing (%s)", (_case, target) => {
    expect(rowNoteOf(target, 2, NOW_MS)).toBeUndefined();
  });
});

describe("rowNoteOf for an item that waits for the CI after the merge", () => {
  const MERGED = {
    ...RUN,
    result: "succeeded" as const,
    prNumber: 34,
    prUrl: "https://github.com/example/repo/pull/34",
  };

  test("shows the pull request and says what it waits for while the item only waits", () => {
    expect(
      rowNoteOf(item("merge_checking", { run: MERGED }), 2, NOW_MS),
    ).toEqual({
      kind: "pull_request",
      text: "PR #34",
      url: "https://github.com/example/repo/pull/34",
      after: "マージの後の CI を待っています",
    });
  });

  test.each([
    ["ci_failed", "マージの後の CI が失敗しました"],
    ["ci_pending", "マージの後の CI が終わっていません"],
  ] as const)(
    "follows the pull request with the problem %s",
    (postMergeProblem, text) => {
      expect(
        rowNoteOf(
          { ...item("merge_checking", { run: MERGED }), postMergeProblem },
          2,
          NOW_MS,
        ),
      ).toMatchObject({ kind: "pull_request", after: text });
    },
  );

  test.each([
    ["a pull request", null],
    ["the address of the pull request", { ...MERGED, prUrl: null }],
  ])("says only what it waits for without %s", (_case, run) => {
    expect(rowNoteOf(item("merge_checking", { run }), 2, NOW_MS)).toEqual({
      kind: "text",
      text: "マージの後の CI を待っています",
    });
  });

  test("does not say that it waits when a problem has no pull request to show", () => {
    expect(
      rowNoteOf(
        { ...item("merge_checking"), postMergeProblem: "ci_failed" },
        2,
        NOW_MS,
      ),
    ).toBeUndefined();
  });
});

describe("stallBandTextOf for an item that waits for the CI after the merge", () => {
  test.each([
    [
      "ci_failed",
      "マージの後の CI が失敗しました。GitHub で確認してください。再実行か後のマージで通れば自動で完了になります。待たずに完了にもできます。",
    ],
    [
      "ci_pending",
      "マージの後の CI が終わっていません。終われば自動で完了になります。待たずに完了にもできます。",
    ],
  ] as const)(
    "tells what to do for the problem %s",
    (postMergeProblem, text) => {
      expect(
        stallBandTextOf(
          { ...item("merge_checking"), postMergeProblem },
          NOW_MS,
        ),
      ).toBe(text);
    },
  );

  test("tells nothing while the item only waits", () => {
    expect(
      stallBandTextOf(
        { ...item("merge_checking"), postMergeProblem: null },
        NOW_MS,
      ),
    ).toBeUndefined();
  });

  test("makes the item one that has a reason not to go on while a person has to decide", () => {
    expect(
      hasStallReason({
        ...item("merge_checking"),
        postMergeProblem: "ci_failed",
      }),
    ).toBe(true);
  });
});

describe("rowNoteOf for an item whose Issue changed", () => {
  const PULL_REQUEST = {
    ...RUN,
    result: "succeeded" as const,
    prNumber: 34,
    prUrl: "https://github.com/example/repo/pull/34",
  };

  test("says that the Issue changed when the item has nothing else to say", () => {
    expect(
      rowNoteOf({ ...item("todo"), issueChanged: true }, 2, NOW_MS),
    ).toEqual({ kind: "text", text: "元の Issue が変わりました" });
  });

  test("adds nothing when the Issue did not change", () => {
    expect(
      rowNoteOf({ ...item("todo"), issueChanged: false }, 2, NOW_MS),
    ).toBeUndefined();
  });

  test("adds nothing when the item does not tell whether the Issue changed", () => {
    expect(rowNoteOf(item("todo"), 2, NOW_MS)).toBeUndefined();
  });

  test("follows the pull request of an item in review", () => {
    const note = rowNoteOf(
      { ...item("in_review", { run: PULL_REQUEST }), issueChanged: true },
      2,
      NOW_MS,
    );

    expect(note).toEqual({
      kind: "pull_request",
      text: "PR #34",
      url: "https://github.com/example/repo/pull/34",
      trailing: "元の Issue が変わりました",
    });
  });

  test("follows what the pull request conflicts says", () => {
    const note = rowNoteOf(
      {
        ...item("in_review", {
          run: PULL_REQUEST,
          pullRequestConflicting: true,
        }),
        issueChanged: true,
      },
      2,
      NOW_MS,
    );

    expect(note).toMatchObject({
      after: "衝突しています",
      trailing: "元の Issue が変わりました",
    });
  });

  test("follows the progress of a running item", () => {
    const note = rowNoteOf(
      { ...item("running", { run: RUN }), issueChanged: true },
      2,
      NOW_MS,
    );

    expect(note).toMatchObject({
      kind: "progress",
      trailing: "元の Issue が変わりました",
    });
  });

  test("follows the reason that an item does not go on", () => {
    const note = rowNoteOf(
      {
        ...item("failed", { run: { ...RUN, failureKind: "checks_failed" } }),
        issueChanged: true,
      },
      2,
      NOW_MS,
    );

    expect(note).toMatchObject({
      kind: "text",
      trailing: "元の Issue が変わりました",
    });
  });

  test("follows the result of a reported investigation", () => {
    const note = rowNoteOf(
      { ...item("reported"), issueChanged: true },
      2,
      NOW_MS,
    );

    expect(note).toEqual({
      kind: "text",
      text: "調査の結果が出ました",
      trailing: "元の Issue が変わりました",
    });
  });
});

describe("rowNoteOf for paused items", () => {
  const PAUSED_RUN = { ...RUN, result: "paused" as const };

  test.each<[string, Partial<WorkItemRunSummary>, number | undefined, string]>([
    ["implementing", { phase: "implementing" }, 2, "実装 · 8分"],
    ["fixing", { phase: "fixing", fixCount: 1 }, 2, "直し 1/2 · 8分"],
    [
      "fixing with an unknown limit",
      { phase: "fixing", fixCount: 1 },
      undefined,
      "直し 1 · 8分",
    ],
  ])(
    "gives only the stage and the active time to a pause by the user (%s)",
    (_case, run, fixLimit, text) => {
      expect(
        rowNoteOf(
          item("paused", {
            run: {
              ...PAUSED_RUN,
              ...run,
              pauseReason: "user",
              activeMs: 8 * 60_000,
            },
          }),
          fixLimit,
          NOW_MS,
        ),
      ).toEqual({ kind: "text", text });
    },
  );

  test.each<[string, Partial<WorkItemRunSummary>, string]>([
    [
      "usage limit",
      {
        pauseReason: "usage_limit",
        resumesAt: new Date(2026, 11, 4, 9, 5).toISOString(),
      },
      "利用の上限に達しました · 9:05 に解除",
    ],
    [
      "factory stopped",
      { pauseReason: "factory_stopped" },
      "実行が途切れました",
    ],
    [
      "factory stopped, which the factory resumes by itself",
      { pauseReason: "factory_stopped", stopResume: "will_resume" },
      "実行が途切れました · 自動で再開します",
    ],
    [
      "factory stopped, which the factory gave up resuming by itself",
      { pauseReason: "factory_stopped", stopResume: "gave_up" },
      "実行が途切れました",
    ],
    [
      "factory stopped, which a person asked to resume",
      {
        pauseReason: "factory_stopped",
        stopResume: "will_resume",
        resumeRequested: true,
      },
      "再開を待っています",
    ],
    [
      "CI files changed",
      { pauseReason: "ci_files_changed" },
      "ワークフローの変更を確認してください",
    ],
    [
      "resume requested",
      { pauseReason: "user", resumeRequested: true },
      "再開を待っています",
    ],
    [
      "an approval of requirements, which a person does not follow with a resume",
      { pauseReason: "requirements_review", resumeRequested: true },
      "承認しました。実行の枠が空いたら続きを進めます",
    ],
    [
      "an approval of a design, which a person does not follow with a resume",
      { pauseReason: "design_review", resumeRequested: true },
      "承認しました。実行の枠が空いたら続きを進めます",
    ],
    [
      "an approval of changes to the workflow files, which a person does not follow with a resume",
      { pauseReason: "ci_files_changed", resumeRequested: true },
      "承認しました。実行の枠が空いたら続きを進めます",
    ],
    [
      "a redo of a design that waits to start, though it has the mark of a resume",
      { pauseReason: "design_redo", resumeRequested: true },
      "設計の書き直しを待っています",
    ],
    [
      "a revision of a mockup that waits to start, though it has the mark of a resume",
      { pauseReason: "mockup_redo", resumeRequested: true },
      "モックアップの直しを待っています",
    ],
    [
      "a redo of requirements that waits to start, though it has the mark of a resume",
      { pauseReason: "requirements_redo", resumeRequested: true },
      "要件の書き直しを待っています",
    ],
    [
      "requirements that wait for a person",
      { pauseReason: "requirements_review", resumeRequested: false },
      "要件の確認を待っています",
    ],
  ])("adds only the pause text (%s)", (_case, run, text) => {
    expect(
      rowNoteOf(
        item("paused", { run: { ...PAUSED_RUN, ...run, activeMs: 60_000 } }),
        2,
        NOW_MS,
      ),
    ).toEqual({ kind: "text", text });
  });

  test("puts the repository reason in the row of an item without a run", () => {
    expect(
      rowNoteOf(item("paused", { startBlocker: "no_push" }), undefined, 0),
    ).toEqual({ kind: "text", text: "リポジトリに push できません" });
  });

  test("adds nothing without a run", () => {
    expect(rowNoteOf(item("paused"), 2, NOW_MS)).toBeUndefined();
  });

  test("adds nothing without a pause reason", () => {
    expect(
      rowNoteOf(item("paused", { run: PAUSED_RUN }), 2, NOW_MS),
    ).toBeUndefined();
  });
});

describe("progressNoteOf", () => {
  test("gives the phase and the start of a running item", () => {
    const running = item("running", {
      run: { ...RUN, phase: "fixing", fixCount: 1, pausedMs: 60_000 },
    });

    expect(progressNoteOf(running, 2)).toEqual({
      revision: false,
      phase: "直し 1/2",
      activeSinceMs: Date.parse(RUN.startedAt) + 60_000,
    });
  });

  test("names the investigation phase of a running investigation", () => {
    const running = {
      ...item("running", { run: RUN }),
      kind: "investigation" as const,
    };

    expect(progressNoteOf(running, 2)?.phase).toBe("調査");
  });

  test.each([
    ["a running item without a run", item("running")],
    ["a paused item", item("paused", { run: { ...RUN, result: "paused" } })],
    [
      "an item in review",
      item("in_review", { run: { ...RUN, result: "succeeded" } }),
    ],
  ])("gives nothing (%s)", (_case, target) => {
    expect(progressNoteOf(target, 2)).toBeUndefined();
  });
});

describe("stallReasonText", () => {
  const PAUSED_RUN = { ...RUN, result: "paused" as const };

  test("tells a parent with a failed, canceled or trashed child only", () => {
    const parent = (stalled: boolean, trashed = false) => ({
      ...item("awaiting_children"),
      childrenProgress: { done: 1, total: 2, stalled, trashed },
    });

    expect([
      stallReasonText(parent(true), NOW_MS),
      stallReasonText(parent(false, true), NOW_MS),
      stallReasonText(parent(false), NOW_MS),
      stallReasonText(item("awaiting_children"), NOW_MS),
    ]).toEqual([
      "失敗か中止のサブタスクがあるため、自動では完了にしません",
      "ごみ箱のサブタスクがあるため、自動では完了にしません",
      undefined,
      undefined,
    ]);
  });

  test.each([
    ["design", "budget", "stage", "設計の工程の金額の上限に達しました"],
    ["requirements", "time", "stage", "要件の工程の時間の上限に達しました"],
    [
      "design",
      "time",
      "run",
      "設計の途中で、1回の実行の時間の上限に達しました",
    ],
  ] as const)(
    "tells the stage and whose limit stopped it (%s, %s, %s)",
    (stage, limit, owner, text) => {
      const failed = item("failed", {
        run: {
          ...RUN,
          result: "failed",
          phase: stage === "design" ? "designing" : "defining_requirements",
          failureKind: limit === "budget" ? "budget_exceeded" : "time_exceeded",
          limitStop: { stage, limit, owner },
        },
      });
      const place =
        owner === "stage" ? STAGE_LIMIT_PLACE_TEXT : RUN_LIMIT_PLACE_TEXT;

      expect([
        stallReasonText(failed, NOW_MS),
        stallBandTextOf(failed, NOW_MS),
      ]).toEqual([text, `${text}。${place}`]);
    },
  );

  test("tells no place for an old failure of a document that does not know the limit", () => {
    const failed = item("failed", {
      run: {
        ...RUN,
        result: "failed",
        phase: "designing",
        failureKind: "budget_exceeded",
      },
    });

    expect(stallBandTextOf(failed, NOW_MS)).toBe(
      "金額の上限が足りず、設計を書けませんでした",
    );
  });

  test("tells no place in the band for a failure that is not of a limit", () => {
    const failed = item("failed", {
      run: { ...RUN, result: "failed", failureKind: "checks_failed" },
    });

    expect(stallBandTextOf(failed, NOW_MS)).toBe("検証が通りませんでした");
  });

  test("tells why a failed item failed", () => {
    const failed = item("failed", {
      run: { ...RUN, result: "failed", failureKind: "checks_failed" },
    });

    expect(stallReasonText(failed, NOW_MS)).toBe("検証が通りませんでした");
  });

  test.each([
    [
      "designing",
      "budget_exceeded",
      "金額の上限が足りず、設計を書けませんでした",
    ],
    [
      "designing",
      "time_exceeded",
      "時間の上限が足りず、設計を書けませんでした",
    ],
    [
      "defining_requirements",
      "budget_exceeded",
      "金額の上限が足りず、要件を書けませんでした",
    ],
    [
      "defining_requirements",
      "time_exceeded",
      "時間の上限が足りず、要件を書けませんでした",
    ],
  ] as const)(
    "says that the stage of the document (%s) ran out of the limit for a failed item (%s)",
    (phase, failureKind, text) => {
      const failed = item("failed", {
        run: { ...RUN, result: "failed", phase, failureKind },
      });

      expect(stallReasonText(failed, NOW_MS)).toBe(text);
    },
  );

  test("keeps the sentence of the limit for a failure in another stage", () => {
    const failed = item("failed", {
      run: {
        ...RUN,
        result: "failed",
        phase: "implementing",
        failureKind: "budget_exceeded",
      },
    });

    expect(stallReasonText(failed, NOW_MS)).toBe("金額の上限に達しました");
  });

  test("tells the failure of the stopped run for an item that waits for input", () => {
    const waiting = item("awaiting_input", {
      run: { ...RUN, result: "failed", failureKind: "checks_failed" },
    });

    expect(stallReasonText(waiting, NOW_MS)).toBe("検証が通りませんでした");
  });

  test("tells the limit of reported investigations for a todo investigation", () => {
    const blocked = item("todo", { startBlocker: "investigation_backlog" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "確認待ちの調査が上限に達しています。結果を確認すると着手します",
    );
  });

  test.each<[string, readonly number[] | undefined, string]>([
    ["one item", [602], "AFK-602 のマージを待っています"],
    ["every item", [602, 603], "AFK-602、AFK-603 のマージを待っています"],
    ["no item", [], "前のサブタスクの PR がマージされるのを待っています"],
    [
      "nothing from an older server",
      undefined,
      "前のサブタスクの PR がマージされるのを待っています",
    ],
  ])("names %s that blocks a todo child", (_case, blockedBy, text) => {
    const blocked = {
      ...item("todo", { startBlocker: "predecessor_unmerged" }),
      blockedBy,
    };

    expect(stallReasonText(blocked, NOW_MS)).toBe(text);
  });

  test("tells that a todo review waits for the CI to finish", () => {
    const blocked = item("todo", { startBlocker: "ci_running" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "CI を待っています（最長30分）",
    );
  });

  test.each([
    ["repository_busy", "同じリポジトリの作業が終わるのを待っています"],
    ["pull_request_busy", "この PR の別の作業が終わるのを待っています"],
    ["docker_busy", "VM が空くのを待っています"],
  ] as const)("tells the wait for another run: %s", (startBlocker, text) => {
    expect(stallReasonText(item("todo", { startBlocker }), NOW_MS)).toBe(text);
  });

  test.each([
    ["docker_not_ready", "Docker Sandboxes の準備ができていません"],
    ["docker_login_missing", "VM で使う Claude にログインしていません"],
    [
      "docker_github_login",
      "Docker Sandboxes に GitHub の認証が登録されています",
    ],
  ] as const)(
    "tells what a run that uses Docker lacks: %s",
    (startBlocker, text) => {
      expect(stallReasonText(item("todo", { startBlocker }), NOW_MS)).toBe(
        text,
      );
    },
  );

  test.each(["paused", "awaiting_input"] as const)(
    "tells the wait for another run before the stop of an item that is %s",
    (status) => {
      const waiting = item(status, {
        run: RUN,
        startBlocker: "repository_busy",
      });

      expect(stallReasonText(waiting, NOW_MS)).toBe(
        "同じリポジトリの作業が終わるのを待っています",
      );
    },
  );

  test("tells nothing for an item that waits for the result to be confirmed", () => {
    expect(
      stallReasonText(item("reported", { run: RUN }), NOW_MS),
    ).toBeUndefined();
  });

  test("tells why the factory cannot start a todo item", () => {
    const blocked = item("todo", { startBlocker: "missing_config" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      ".afktory/config.json がありません",
    );
  });

  test("tells that the config file is already there for a setup item", () => {
    const blocked = item("todo", { startBlocker: "config_present" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "設定のファイルはすでにあります",
    );
  });

  test("tells that another setup item of the repository is in progress", () => {
    const blocked = item("todo", { startBlocker: "setup_in_progress" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "このリポジトリの初期設定がすでに進んでいます",
    );
  });

  test("tells that the extension repository must not be used", () => {
    const blocked = item("todo", { startBlocker: "extension_denied" });

    expect(stallReasonText(blocked, NOW_MS)).toBe("拡張リポジトリを使えません");
  });

  test("tells that the extension repository cannot be synced", () => {
    const blocked = item("todo", { startBlocker: "extension_unavailable" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "拡張リポジトリを取り込めません",
    );
  });

  test("tells that the extension repository is not valid", () => {
    const blocked = item("todo", { startBlocker: "extension_invalid" });

    expect(stallReasonText(blocked, NOW_MS)).toBe(
      "拡張リポジトリの中身が正しくありません",
    );
  });

  test("puts the repository reason before the pause reason", () => {
    const paused = item("paused", {
      startBlocker: "no_push",
      run: { ...PAUSED_RUN, pauseReason: "user" },
    });

    expect(stallReasonText(paused, NOW_MS)).toBe(
      "リポジトリに push できません",
    );
  });

  test("puts the failure before a start blocker", () => {
    const failed = item("failed", {
      startBlocker: "no_product",
      run: { ...RUN, result: "failed", failureKind: "checks_failed" },
    });

    expect(stallReasonText(failed, NOW_MS)).toBe("検証が通りませんでした");
  });

  test.each<[string, Partial<WorkItemRunSummary>, string]>([
    [
      "factory stopped",
      { pauseReason: "factory_stopped" },
      "実行が途切れました",
    ],
    [
      "factory stopped, which the factory resumes by itself",
      { pauseReason: "factory_stopped", stopResume: "will_resume" },
      "実行が途切れました · 自動で再開します",
    ],
    [
      "a mark of an automatic resume on a pause by another reason",
      { pauseReason: "usage_limit", stopResume: "will_resume" },
      "利用の上限に達しました",
    ],
    [
      "usage limit without a reset time",
      { pauseReason: "usage_limit" },
      "利用の上限に達しました",
    ],
    [
      "usage limit with a reset time",
      {
        pauseReason: "usage_limit",
        resumesAt: new Date(2026, 11, 4, 9, 5).toISOString(),
      },
      "利用の上限に達しました · 9:05 に解除",
    ],
    [
      "a pause by the user with a resume requested",
      { pauseReason: "user", resumeRequested: true },
      "再開を待っています",
    ],
  ])("tells why a paused item stopped (%s)", (_case, run, text) => {
    const paused = item("paused", { run: { ...PAUSED_RUN, ...run } });

    expect(stallReasonText(paused, NOW_MS)).toBe(text);
  });

  test.each([
    ["a running item", item("running", { run: RUN })],
    [
      "an item in review",
      item("in_review", {
        run: {
          ...RUN,
          result: "succeeded",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      }),
    ],
    ["a done item", item("done")],
    ["a canceled item", item("canceled")],
    ["an on-hold item", item("on_hold")],
    ["a todo item the factory can start", item("todo")],
    ["a failed item without a run", item("failed")],
    ["a failed item without a failure kind", item("failed", { run: RUN })],
    [
      "a failed item with only a start blocker",
      item("failed", { startBlocker: "no_product" }),
    ],
    ["a paused item without a run", item("paused")],
    [
      "a paused item without a pause reason",
      item("paused", { run: PAUSED_RUN }),
    ],
    [
      "an item the user paused",
      item("paused", {
        run: { ...PAUSED_RUN, pauseReason: "user", activeMs: 8 * 60_000 },
      }),
    ],
  ])("tells nothing (%s)", (_case, target) => {
    expect(stallReasonText(target, NOW_MS)).toBeUndefined();
  });
});

describe("hasStallReason", () => {
  const PAUSED = { ...RUN, result: "paused" as const };

  test.each<[string, ReturnType<typeof item>]>([
    [
      "a failed item with a failure kind",
      item("failed", {
        run: { ...RUN, result: "failed", failureKind: "checks_failed" },
      }),
    ],
    [
      "an item that waits for input with a failure kind",
      item("awaiting_input", {
        run: { ...RUN, result: "failed", failureKind: "checks_failed" },
      }),
    ],
    [
      "a paused item the factory stopped",
      item("paused", { run: { ...PAUSED, pauseReason: "factory_stopped" } }),
    ],
    [
      "a paused item whose resume was requested",
      item("paused", {
        run: { ...PAUSED, pauseReason: "user", resumeRequested: true },
      }),
    ],
    [
      "a paused item the repository cannot resume",
      item("paused", {
        startBlocker: "no_push",
        run: { ...PAUSED, pauseReason: "user" },
      }),
    ],
    [
      "a todo item with a start blocker",
      item("todo", { startBlocker: "no_product" }),
    ],
  ])("is true for %s", (_case, target) => {
    expect(hasStallReason(target)).toBe(true);
  });

  test.each<[string, ReturnType<typeof item>]>([
    ["a todo item the factory can start", item("todo")],
    ["a running item", item("running", { run: RUN })],
    [
      "an item the user paused",
      item("paused", { run: { ...PAUSED, pauseReason: "user" } }),
    ],
    ["a failed item without a run", item("failed")],
    ["a done item", item("done")],
    [
      "an on-hold item with a stale start blocker",
      item("on_hold", { startBlocker: "no_product" }),
    ],
  ])("is false for %s", (_case, target) => {
    expect(hasStallReason(target)).toBe(false);
  });
});

describe("isRevisionRun", () => {
  test("is true for a run that has an origin run", () => {
    expect(isRevisionRun({ originRunId: "run-0" })).toBe(true);
  });

  test("is false for a run that made the pull request", () => {
    expect(isRevisionRun({ originRunId: null })).toBe(false);
  });

  test.each([null, undefined] as const)("is false for %p", (run) => {
    expect(isRevisionRun(run)).toBe(false);
  });
});

describe("revisionMarkOf", () => {
  test("is the revision mark for a run that did not end without a commit", () => {
    expect(revisionMarkOf({ noCommitEnding: null })).toBe(REVISION_MARK);
  });

  test("is the answer label for a run that ended as answered", () => {
    expect(revisionMarkOf({ noCommitEnding: "request_answered" })).toBe(
      REPLY_KIND_LABELS.answer,
    );
  });

  test("is the decline label for a run that ended as declined", () => {
    expect(revisionMarkOf({ noCommitEnding: "request_declined" })).toBe(
      REPLY_KIND_LABELS.decline,
    );
  });
});

describe("revisionStateOf", () => {
  const REVISION = { originRunId: "run-0", result: "failed" } as const;
  const IMPLEMENTATION = { originRunId: null, result: "succeeded" } as const;

  test("is queued while a request waits, whatever the latest run is", () => {
    expect(
      revisionStateOf(
        { status: "in_review", changeRequestQueued: true },
        REVISION,
      ),
    ).toBe("queued");
  });

  test("is waiting for auto run while a request of comments waits and auto run is off", () => {
    expect(
      revisionStateOf(
        {
          status: "in_review",
          changeRequestQueued: true,
          changeRequestWait: "auto_run",
        },
        REVISION,
      ),
    ).toBe("waiting_auto_run");
  });

  test("is waiting for the resolution while a request of the factory waits to resolve the conflict", () => {
    expect(
      revisionStateOf(
        {
          status: "in_review",
          changeRequestQueued: true,
          changeRequestWait: "resolution",
        },
        REVISION,
      ),
    ).toBe("waiting_resolution");
  });

  test.each([
    ["finding_off", "waiting_finding_off"],
    ["finding_review_off", "waiting_finding_review_off"],
    ["finding_label", "waiting_finding_label"],
    ["finding_label_unverified", "waiting_finding_check"],
    ["repository_unavailable", "waiting_access"],
    ["usage_threshold", "waiting_usage_threshold"],
    ["usage_limited", "waiting_usage_limit"],
    ["repository_busy", "waiting_repository"],
    ["pull_request_busy", "waiting_pull_request"],
    ["docker_busy", "waiting_docker"],
    ["docker_not_ready", "waiting_docker_setup"],
    ["docker_login_missing", "waiting_docker_login"],
    ["docker_github_login", "waiting_docker_github"],
    ["held", "waiting_hold"],
    ["update_pending", "waiting_update"],
  ] as const)(
    "is waiting for a wait of the item: %s",
    (changeRequestWait, expected) => {
      expect(
        revisionStateOf(
          {
            status: "in_review",
            changeRequestQueued: true,
            changeRequestWait,
          },
          REVISION,
        ),
      ).toBe(expected);
    },
  );

  test("is queued when the request does not wait for auto run", () => {
    expect(
      revisionStateOf(
        {
          status: "in_review",
          changeRequestQueued: true,
          changeRequestWait: undefined,
        },
        REVISION,
      ),
    ).toBe("queued");
  });

  test("is failed after the latest run, a revision, failed", () => {
    expect(
      revisionStateOf(
        { status: "in_review", changeRequestQueued: false },
        REVISION,
      ),
    ).toBe("failed");
  });

  test.each([
    ["a revision that succeeded", { ...REVISION, result: "succeeded" }],
    ["a revision that was canceled", { ...REVISION, result: "canceled" }],
    [
      "an implementation run that failed",
      { ...IMPLEMENTATION, result: "failed" },
    ],
    ["no run", null],
    ["a run that is not known", undefined],
  ] as const)("is nothing after %s", (_case, run) => {
    expect(
      revisionStateOf({ status: "in_review", changeRequestQueued: false }, run),
    ).toBeUndefined();
  });

  test.each(["running", "failed", "paused", "done"] as const)(
    "is nothing while the item is %s",
    (status) => {
      expect(
        revisionStateOf({ status, changeRequestQueued: true }, REVISION),
      ).toBeUndefined();
    },
  );
});

describe("revisionNoticeText", () => {
  test.each([
    ["queued", "実行の枠が空いたら修正を始めます"],
    [
      "waiting_auto_run",
      "自動進行が無効のためまだ始めません。自動進行を有効にするか、画面から修正依頼か質問を追加すると始めます",
    ],
    ["waiting_resolution", "ファクトリーが並べた衝突の解消は今は始まりません"],
    [
      "waiting_repository",
      "同じリポジトリの作業が終わるのを待っています。終わると修正を始めます",
    ],
    [
      "waiting_pull_request",
      "この PR の別の作業が終わるのを待っています。終わると修正を始めます",
    ],
    [
      "waiting_finding_off",
      "設定の「指摘の自動修正」が無効のためまだ始めません。有効にすると始めます",
    ],
    [
      "waiting_finding_review_off",
      "設定の「PR のレビュー」が無効のためまだ始めません。有効にすると始めます",
    ],
    [
      "waiting_finding_label",
      "レビューのラベルが今も付いているか確認できないためまだ始めません。ラベルを付け直すと、もう一度確認して始めます",
    ],
    [
      "waiting_finding_check",
      "レビューのラベルを確認しています。確認が終わると修正を始めます",
    ],
    [
      "waiting_access",
      "リポジトリを使えないためまだ始めません。使えるようになると始めます",
    ],
    [
      "waiting_usage_threshold",
      "使用率が新しく着手しない値に達しているためまだ始めません。下がると始めます",
    ],
    [
      "waiting_usage_limit",
      "利用の上限に達しているためまだ始めません。解除されると始めます",
    ],
    ["waiting_hold", "更新の準備のためまだ始めません。終わると始めます"],
    [
      "waiting_update",
      "新しいバージョンへの更新を待っているためまだ始めません。更新が終わると始めます",
    ],
    ["failed", "修正できませんでした。PR は依頼の前のままです"],
  ] as const)("says what happens next (%s)", (state, text) => {
    expect(revisionNoticeText(state)).toBe(text);
  });
});

describe("changeRequestWaitText", () => {
  test.each([
    ["auto_run", "waiting_auto_run"],
    ["resolution", "waiting_resolution"],
    ["review", "waiting_review"],
    ["finding_off", "waiting_finding_off"],
    ["finding_review_off", "waiting_finding_review_off"],
    ["finding_label", "waiting_finding_label"],
    ["finding_label_unverified", "waiting_finding_check"],
    ["repository_unavailable", "waiting_access"],
    ["usage_threshold", "waiting_usage_threshold"],
    ["usage_limited", "waiting_usage_limit"],
    ["repository_busy", "waiting_repository"],
    ["pull_request_busy", "waiting_pull_request"],
    ["docker_busy", "waiting_docker"],
    ["docker_not_ready", "waiting_docker_setup"],
    ["docker_login_missing", "waiting_docker_login"],
    ["docker_github_login", "waiting_docker_github"],
    ["held", "waiting_hold"],
    ["update_pending", "waiting_update"],
  ] as const)(
    "says the same as the notice of the state (%s)",
    (wait, state) => {
      expect(changeRequestWaitText(wait)).toBe(revisionNoticeText(state));
    },
  );
});

describe("the reason of an item that the factory canceled", () => {
  test("is told for a canceled item whose Issue was closed", () => {
    expect(
      stallReasonText(
        { ...item("canceled"), cancelReason: "issue_closed" },
        NOW_MS,
      ),
    ).toBe("Issue が閉じられたので中止しました。");
  });

  test("is told for a canceled item whose pull request was closed", () => {
    expect(
      stallReasonText(
        { ...item("canceled"), cancelReason: "pr_closed" },
        NOW_MS,
      ),
    ).toBe("PR が閉じられたので中止しました。");
  });

  test("is told for a canceled item whose pull request a newer item reviews", () => {
    expect(
      stallReasonText(
        { ...item("canceled"), cancelReason: "pr_taken" },
        NOW_MS,
      ),
    ).toBe(PR_TAKEN_CANCEL_TEXT);
  });

  test("says that a newer item reviews the pull request", () => {
    expect(PR_TAKEN_CANCEL_TEXT).toBe(
      "新しいタスクがこの PR をレビューしているので中止しました。",
    );
  });

  test("is the text that afktory show shares", () => {
    expect(ISSUE_CLOSED_CANCEL_TEXT).toBe(
      "Issue が閉じられたので中止しました。",
    );
  });

  test("is the text for a closed pull request that the band shares", () => {
    expect(PR_CLOSED_CANCEL_TEXT).toBe("PR が閉じられたので中止しました。");
  });

  test("is not told for a canceled item that a person canceled", () => {
    expect(
      stallReasonText({ ...item("canceled"), cancelReason: null }, NOW_MS),
    ).toBeUndefined();
  });

  test("is not told for a canceled item that has no reason field", () => {
    expect(stallReasonText(item("canceled"), NOW_MS)).toBeUndefined();
  });

  test("is the text of the band of the detail screen", () => {
    expect(
      stallBandTextOf(
        { ...item("canceled"), cancelReason: "issue_closed" },
        NOW_MS,
      ),
    ).toBe("Issue が閉じられたので中止しました。");
  });

  test("is the note of a row that has the reason", () => {
    expect(
      rowNoteOf(
        { ...item("canceled"), cancelReason: "issue_closed" },
        undefined,
        NOW_MS,
      ),
    ).toEqual({ kind: "text", text: "Issue が閉じられたので中止しました。" });
  });
});

describe("doneReasonText", () => {
  const DONE = { status: "done", doneReason: "no_change_needed" } as const;

  test("tells that a person completed the item without a change", () => {
    expect(doneReasonText({ ...DONE, issueClose: null })).toBe(
      "変更不要として完了にしました。",
    );
  });

  test("tells the same for an item whose detail has no Issue field", () => {
    expect(doneReasonText(DONE)).toBe("変更不要として完了にしました。");
  });

  test.each([
    ["keep_open", "元の Issue は開いたままです。"],
    ["pending", "元の Issue をこれから閉じます。"],
    ["closed", "元の Issue も閉じました。"],
    ["failed", "元の Issue は閉じられませんでした。GitHub で閉じてください。"],
  ] as const)(
    "adds the sentence of the Issue that is %s",
    (issueClose, text) => {
      expect(doneReasonText({ ...DONE, issueClose })).toBe(
        `変更不要として完了にしました。${text}`,
      );
    },
  );

  test("tells that the item was completed without a change over MCP", () => {
    expect(
      doneReasonText({
        status: "done",
        doneReason: "no_change_needed_over_mcp",
        issueClose: "closed",
      }),
    ).toBe("MCP から変更不要で完了にしました。元の Issue も閉じました。");
  });

  test("tells that the result was confirmed over MCP", () => {
    expect(
      doneReasonText({ status: "done", doneReason: "confirmed_over_mcp" }),
    ).toBe("MCP から結果を確認して完了にしました。");
  });

  test.each([
    ["pr_merged", "PR がマージされたので完了にしました。"],
    ["pr_closed", "PR が閉じられたので完了にしました。"],
  ] as const)("tells that the pull request ended (%s)", (doneReason, text) => {
    expect(doneReasonText({ status: "done", doneReason })).toBe(text);
  });

  test("tells that the review found nothing", () => {
    expect(doneReasonText({ status: "done", doneReason: "review_clean" })).toBe(
      "指摘がなかったので完了にしました。",
    );
  });

  test("tells that the re-review was skipped after nits were fixed", () => {
    expect(
      doneReasonText({ status: "done", doneReason: "review_nits_fixed" }),
    ).toBe(
      "軽い直しだけだったので、直した後の再レビューを省いて完了にしました。",
    );
  });

  test("tells that the factory finished an audit with no problem", () => {
    expect(doneReasonText({ status: "done", doneReason: "audit_clean" })).toBe(
      "問題なしだったので、ファクトリーが完了にしました。",
    );
  });

  test("tells that the factory recorded the findings of an audit and finished it", () => {
    expect(
      doneReasonText({ status: "done", doneReason: "audit_recorded" }),
    ).toBe("見つかった問題を記録して、ファクトリーが完了にしました。");
  });

  test("is made of the shared texts of the pull request", () => {
    expect([
      PR_MERGED_DONE_TEXT,
      PR_CLOSED_DONE_TEXT,
      REVIEW_CLEAN_DONE_TEXT,
      REVIEW_NITS_FIXED_DONE_TEXT,
      AUDIT_CLEAN_DONE_TEXT,
      AUDIT_RECORDED_DONE_TEXT,
    ]).toEqual([
      "PR がマージされたので完了にしました。",
      "PR が閉じられたので完了にしました。",
      "指摘がなかったので完了にしました。",
      "軽い直しだけだったので、直した後の再レビューを省いて完了にしました。",
      "問題なしだったので、ファクトリーが完了にしました。",
      "見つかった問題を記録して、ファクトリーが完了にしました。",
    ]);
  });

  test("is made of the shared texts over MCP", () => {
    expect([
      NO_CHANGE_OVER_MCP_DONE_TEXT,
      CONFIRMED_OVER_MCP_DONE_TEXT,
    ]).toEqual([
      "MCP から変更不要で完了にしました。",
      "MCP から結果を確認して完了にしました。",
    ]);
  });

  test("is made of the shared texts", () => {
    expect([
      NO_CHANGE_DONE_TEXT,
      ISSUE_LEFT_OPEN_TEXT,
      ISSUE_CLOSING_TEXT,
      ISSUE_CLOSED_TEXT,
      ISSUE_NOT_CLOSED_TEXT,
    ]).toEqual([
      "変更不要として完了にしました。",
      "元の Issue は開いたままです。",
      "元の Issue をこれから閉じます。",
      "元の Issue も閉じました。",
      "元の Issue は閉じられませんでした。GitHub で閉じてください。",
    ]);
  });

  test.each([
    ["a done item without a reason", "done", null],
    ["a done item that has no reason field", "done", undefined],
    ["an item that is not done", "canceled", "no_change_needed"],
  ] as const)("tells nothing for %s", (_case, status, doneReason) => {
    expect(
      doneReasonText({ status, doneReason, issueClose: "closed" }),
    ).toBeUndefined();
  });

  test("is not given to the band of the reasons that stop an item", () => {
    expect(stallBandTextOf(item("done"), NOW_MS)).toBeUndefined();
  });
});

describe("rereviewPendingText", () => {
  test.each([
    ["reply", "指摘への返信を受けてもう一度レビューします。"],
    ["relabel", "ラベルが付け直されたのでもう一度レビューします。"],
    ["fix", "指摘を直す修正が push されたのでもう一度レビューします。"],
  ] as const)(
    "tells that a waiting review item waits for a re-review (%s)",
    (rereviewPending, text) => {
      expect(
        rereviewPendingText({
          status: "todo",
          startBlocker: null,
          rereviewPending,
        }),
      ).toBe(text);
    },
  );

  test("tells that a reported item keeps a re-label that waits for the post", () => {
    expect(
      rereviewPendingText({
        status: "reported",
        startBlocker: null,
        relabelKept: true,
      }),
    ).toBe(REREVIEW_KEPT_TEXT);
  });

  test.each([
    ["fix_queued", "指摘を直す修正を、実行の枠が空いたら始めます。"],
    [
      "fix_update_hold",
      "更新の準備のため指摘を直す修正はまだ始めません。終わると始めます。",
    ],
    [
      "fix_update_pending",
      "新しいバージョンへの更新を待っているため指摘を直す修正はまだ始めません。更新が終わると始めます。",
    ],
    ["fix_running", "指摘を直す修正を実行しています。"],
    ["rereview_pending", REREVIEW_FIX_PENDING_TEXT],
  ] as const)(
    "tells what a reported review waits for (%s)",
    (findingFixWait, text) => {
      expect(
        rereviewPendingText({
          status: "reported",
          startBlocker: null,
          findingFixWait,
        }),
      ).toBe(text);
    },
  );

  test("tells the wait for the fix before the re-label that is kept", () => {
    expect(
      rereviewPendingText({
        status: "reported",
        startBlocker: null,
        relabelKept: true,
        findingFixWait: "fix_running",
      }),
    ).toBe("指摘を直す修正を実行しています。");
  });

  test.each([false, undefined])(
    "tells nothing for a reported item that keeps no re-label (%s)",
    (relabelKept) => {
      expect(
        rereviewPendingText({
          status: "reported",
          startBlocker: null,
          relabelKept,
        }),
      ).toBeUndefined();
    },
  );

  test("says that the re-review starts once the post is settled", () => {
    expect(REREVIEW_KEPT_TEXT).toBe(
      "ラベルが付け直されました。レビューの投稿が終わったら、もう一度レビューします。",
    );
  });

  test("is made of the shared texts", () => {
    expect([
      REREVIEW_REPLY_PENDING_TEXT,
      REREVIEW_RELABEL_PENDING_TEXT,
      REREVIEW_FIX_PENDING_TEXT,
    ]).toEqual([
      "指摘への返信を受けてもう一度レビューします。",
      "ラベルが付け直されたのでもう一度レビューします。",
      "指摘を直す修正が push されたのでもう一度レビューします。",
    ]);
  });

  test.each([
    ["an item that is not waiting", "running", null, null],
    ["an item that waits for no re-review", "todo", null, null],
    ["an item that has no such field", "todo", null, undefined],
    ["an item that cannot start", "todo", "no_product", "reply"],
  ] as const)(
    "tells nothing for %s",
    (_case, status, startBlocker, rereviewPending) => {
      expect(
        rereviewPendingText({ status, startBlocker, rereviewPending }),
      ).toBeUndefined();
    },
  );

  test("is not given to the band of the reasons that stop an item", () => {
    const waiting = { ...item("todo"), rereviewPending: "reply" } as const;

    expect(stallBandTextOf(waiting, NOW_MS)).toBeUndefined();
  });
});

describe("an item whose continuation the factory holds", () => {
  const WAITS: readonly [ContinuationWait, string][] = [
    ["held", "更新の準備のため続きはまだ始めません。終わると始めます"],
    [
      "update_pending",
      "新しいバージョンへの更新を待っているため続きはまだ始めません。更新が終わると始めます",
    ],
    [
      "usage_limited",
      "利用の上限に達しているため続きはまだ始めません。解除されると始めます",
    ],
  ];
  const answered = (overrides: Parameters<typeof item>[1] = {}) =>
    item("awaiting_input", { run: RUN, inputState: "queued", ...overrides });
  const resumed = (
    pauseReason: WorkItemRunSummary["pauseReason"],
    overrides: Parameters<typeof item>[1] = {},
  ) =>
    item("paused", {
      run: { ...RUN, result: "paused", pauseReason, resumeRequested: true },
      ...overrides,
    });

  describe.each(WAITS)("%s", (continuationWait, text) => {
    test.each([
      ["an answer", answered({ continuationWait }), text],
      ["a resume", resumed("user", { continuationWait }), text],
      [
        "an approval",
        resumed("design_review", { continuationWait }),
        `承認しました。${text}`,
      ],
    ])("is told in the band and in the row after %s", (_case, facts, told) => {
      expect([
        stallBandTextOf(facts, NOW_MS),
        rowNoteOf(facts, 2, NOW_MS),
      ]).toEqual([told, { kind: "text", text: told }]);
    });
  });

  test.each(["not_found", "owner_outside", "no_push", "archived"] as const)(
    "yields to the repository that cannot be used (%s)",
    (startBlocker) => {
      expect(
        continuationHoldOf({ startBlocker, continuationWait: "held" }),
      ).toBe("repository_denied");
    },
  );

  test.each(["docker_not_ready", "docker_login_missing"] as const)(
    "yields to the preparation of Docker that is missing (%s)",
    (startBlocker) => {
      const hold = continuationHoldOf({
        startBlocker,
        continuationWait: "held",
      });

      expect(hold === null ? null : continuationWaitText(hold)).toBe(
        "VM を使う準備が足りないため続きはまだ始めません",
      );
    },
  );

  test.each(["repository_busy", null] as const)(
    "is what holds the continuation when the repository can be used (%s)",
    (startBlocker) => {
      expect([
        continuationHoldOf({ startBlocker, continuationWait: "held" }),
        continuationHoldOf({ startBlocker, continuationWait: null }),
      ]).toEqual(["held", null]);
    },
  );

  test.each(["repository_busy", "pull_request_busy", "docker_busy"] as const)(
    "is told before the overlap with another run (%s)",
    (startBlocker) => {
      const facts = { continuationWait: "held", startBlocker } as const;

      expect([
        stallBandTextOf(answered(facts), NOW_MS),
        stallBandTextOf(resumed("user", facts), NOW_MS),
      ]).toEqual([
        "更新の準備のため続きはまだ始めません。終わると始めます",
        "更新の準備のため続きはまだ始めません。終わると始めます",
      ]);
    },
  );

  test("leaves the overlap to an item that waits for a slot only", () => {
    expect(
      stallBandTextOf(answered({ startBlocker: "repository_busy" }), NOW_MS),
    ).toBe("同じリポジトリの作業が終わるのを待っています");
  });

  test("is told after a reason that a person solves", () => {
    const facts = {
      continuationWait: "held",
      startBlocker: "no_push",
    } as const;

    expect([
      stallBandTextOf(answered(facts), NOW_MS),
      stallBandTextOf(resumed("user", facts), NOW_MS),
    ]).toEqual([
      "リポジトリに push できません",
      "リポジトリに push できません",
    ]);
  });

  test.each([
    ["requirements_redo", "要件の書き直しを待っています"],
    ["design_redo", "設計の書き直しを待っています"],
    ["mockup_redo", "モックアップの直しを待っています"],
  ] as const)(
    "does not change the band of a redo (%s)",
    (pauseReason, text) => {
      const wait = { continuationWait: "held" } as const;

      expect([
        stallBandTextOf(resumed(pauseReason, wait), NOW_MS),
        stallBandTextOf(
          resumed(pauseReason, { ...wait, startBlocker: "repository_busy" }),
          NOW_MS,
        ),
      ]).toEqual([text, "同じリポジトリの作業が終わるのを待っています"]);
    },
  );
});

describe("an item that waits for input", () => {
  const STOPPED = {
    ...RUN,
    result: "failed",
    failureKind: "checks_failed",
  } as const;

  test("gives the failure of the stopped run to the row while nobody answered", () => {
    expect(
      rowNoteOf(
        item("awaiting_input", { run: STOPPED, inputState: "unanswered" }),
        2,
        NOW_MS,
      ),
    ).toEqual({ kind: "text", text: "検証が通りませんでした" });
  });

  test("tells the row that the item waits for a slot after the answer", () => {
    expect(
      rowNoteOf(
        item("awaiting_input", { run: STOPPED, inputState: "queued" }),
        2,
        NOW_MS,
      ),
    ).toEqual({ kind: "text", text: "続きを待っています" });
  });

  test("gives the failure of the stopped run to the band while nobody answered", () => {
    expect(
      stallBandTextOf(
        item("awaiting_input", { run: STOPPED, inputState: "unanswered" }),
        NOW_MS,
      ),
    ).toBe("検証が通りませんでした");
  });

  test("tells the band that the run starts when a slot is free after the answer", () => {
    expect(
      stallBandTextOf(
        item("awaiting_input", { run: STOPPED, inputState: "queued" }),
        NOW_MS,
      ),
    ).toBe("実行の枠が空いたら続きを始めます");
  });

  test.each(["row", "band"] as const)(
    "puts the repository reason before the answer in the %s",
    (surface) => {
      expect(
        stallReasonText(
          item("awaiting_input", {
            run: STOPPED,
            inputState: "queued",
            startBlocker: "no_push",
          }),
          NOW_MS,
          undefined,
          surface,
        ),
      ).toBe("リポジトリに push できません");
    },
  );

  describe("when the fix limit was reached", () => {
    const REACHED = { ...STOPPED, fixCount: 2 } as const;
    const bandOfStop = (
      run: WorkItemRunSummary,
      fixLimit: number | undefined,
      inputState: "unanswered" | "queued" = "unanswered",
    ) =>
      stallBandTextOf(
        { ...item("awaiting_input", { run, inputState }), fixLimit },
        NOW_MS,
      );

    test("says in the band that the limit was reached after the checks failed", () => {
      expect(bandOfStop(REACHED, 2)).toBe(
        "検証が通りませんでした。直しの上限（2回）に達しました",
      );
    });

    test("says in the band that the limit was reached after a missing trailer", () => {
      expect(
        bandOfStop({ ...REACHED, failureKind: "missing_trailer" }, 2),
      ).toBe("署名のないコミットが残りました。直しの上限（2回）に達しました");
    });

    test("says in the band that no fix was started for want of budget", () => {
      expect(
        stallBandTextOf(
          {
            ...item("awaiting_input", {
              run: { ...STOPPED, fixCount: 1 },
              inputState: "unanswered",
            }),
            fixLimit: 2,
            fixNotStarted: true,
          },
          NOW_MS,
        ),
      ).toBe(
        "検証が通りませんでした。残りの金額が足りず直しを始められませんでした",
      );
    });

    test("says the budget and not the limit when both could be said", () => {
      expect(
        stallBandTextOf(
          {
            ...item("awaiting_input", {
              run: REACHED,
              inputState: "unanswered",
            }),
            fixLimit: 2,
            fixNotStarted: true,
          },
          NOW_MS,
        ),
      ).toContain("残りの金額が足りず");
    });

    test("says only the limit and where to change it for a stop that does not go through the fix rounds when no fix was started", () => {
      expect(
        stallBandTextOf(
          {
            ...item("awaiting_input", {
              run: { ...REACHED, failureKind: "budget_exceeded" },
              inputState: "unanswered",
            }),
            fixNotStarted: true,
          },
          NOW_MS,
        ),
      ).toBe(`金額の上限に達しました。${RUN_LIMIT_PLACE_TEXT}`);
    });

    test("keeps the short text in the row", () => {
      expect(
        rowNoteOf(
          {
            ...item("awaiting_input", {
              run: REACHED,
              inputState: "unanswered",
            }),
          },
          2,
          NOW_MS,
        ),
      ).toEqual({ kind: "text", text: "検証が通りませんでした" });
    });

    test("keeps the short text in the band while fixes are left", () => {
      expect(bandOfStop({ ...STOPPED, fixCount: 1 }, 2)).toBe(
        "検証が通りませんでした",
      );
    });

    test("keeps the short text in the band when the limit is not known", () => {
      expect(bandOfStop(REACHED, undefined)).toBe("検証が通りませんでした");
    });

    test("says only the limit and where to change it for a stop that does not go through the fix rounds", () => {
      expect(
        bandOfStop({ ...REACHED, failureKind: "budget_exceeded" }, 2),
      ).toBe(`金額の上限に達しました。${RUN_LIMIT_PLACE_TEXT}`);
    });

    test("tells the band about the queue after the answer", () => {
      expect(bandOfStop(REACHED, 2, "queued")).toBe(
        "実行の枠が空いたら続きを始めます",
      );
    });
  });

  describe("bandShowsStopReason", () => {
    test("is true while nobody answered", () => {
      expect(
        bandShowsStopReason(
          item("awaiting_input", { run: STOPPED, inputState: "unanswered" }),
        ),
      ).toBe(true);
    });

    test("is true when no stop is open", () => {
      expect(
        bandShowsStopReason(
          item("awaiting_input", { run: STOPPED, inputState: null }),
        ),
      ).toBe(true);
    });

    test("is false after the answer, when the band tells about the queue", () => {
      expect(
        bandShowsStopReason(
          item("awaiting_input", { run: STOPPED, inputState: "queued" }),
        ),
      ).toBe(false);
    });

    test("is false when the repository reason takes the band", () => {
      expect(
        bandShowsStopReason(
          item("awaiting_input", {
            run: STOPPED,
            inputState: "unanswered",
            startBlocker: "no_push",
          }),
        ),
      ).toBe(false);
    });

    test("is false without a run", () => {
      expect(
        bandShowsStopReason(item("awaiting_input", { inputState: null })),
      ).toBe(false);
    });

    test("is false for an item that failed, whose band does not say the fix sentence", () => {
      expect(bandShowsStopReason(item("failed", { run: STOPPED }))).toBe(false);
    });
  });

  test("is a stall reason for the page to open on the runs tab, also after the answer", () => {
    expect(
      hasStallReason(
        item("awaiting_input", { run: STOPPED, inputState: "queued" }),
      ),
    ).toBe(true);
  });

  // やり直しの途中で落ちると、入力待ちのタスクに、開いた止まりが残らない(`inputState` が null)。帯は、止まった実行の理由を、それでも言う。
  test("gives the failure of the stopped run to the band when no stop is open", () => {
    expect(
      stallBandTextOf(
        item("awaiting_input", { run: STOPPED, inputState: null }),
        NOW_MS,
      ),
    ).toBe("検証が通りませんでした");
  });

  test("is a stall reason for the page to open on the runs tab when no stop is open", () => {
    expect(
      hasStallReason(
        item("awaiting_input", { run: STOPPED, inputState: null }),
      ),
    ).toBe(true);
  });

  test("gives no text for an item that waits without a run", () => {
    expect(
      stallReasonText(item("awaiting_input", { inputState: null }), NOW_MS),
    ).toBeUndefined();
  });
});

describe("stallBandTextOf", () => {
  const FAILED_REVISION = {
    ...RUN,
    result: "failed",
    failureKind: "checks_failed",
    originRunId: "run-0",
  } as const;

  test("is the stall reason for a failed item", () => {
    const failed = item("failed", { run: FAILED_REVISION });

    expect(stallBandTextOf(failed, NOW_MS)).toBe(
      stallReasonText(failed, NOW_MS),
    );
  });

  test("is the notice of a waiting request for an item in review", () => {
    expect(
      stallBandTextOf(item("in_review", { changeRequestQueued: true }), NOW_MS),
    ).toBe("実行の枠が空いたら修正を始めます");
  });

  test("is the notice of the auto run for a request of comments that waits for it", () => {
    expect(
      stallBandTextOf(
        {
          ...item("in_review", { changeRequestQueued: true }),
          changeRequestWait: "auto_run",
        },
        NOW_MS,
      ),
    ).toBe(revisionNoticeText("waiting_auto_run"));
  });

  test("is the notice of the waiting resolution for a request of the factory that does not start", () => {
    expect(
      stallBandTextOf(
        {
          ...item("in_review", { changeRequestQueued: true }),
          changeRequestWait: "resolution",
        },
        NOW_MS,
      ),
    ).toBe(revisionNoticeText("waiting_resolution"));
  });

  test("is the notice of the waiting repository for a request that waits for another run", () => {
    expect(
      stallBandTextOf(
        {
          ...item("in_review", { changeRequestQueued: true }),
          changeRequestWait: "repository_busy",
        },
        NOW_MS,
      ),
    ).toBe(revisionNoticeText("waiting_repository"));
  });

  test("is the notice of the waiting pull request for a request whose pull request another run writes", () => {
    expect(
      stallBandTextOf(
        {
          ...item("in_review", { changeRequestQueued: true }),
          changeRequestWait: "pull_request_busy",
        },
        NOW_MS,
      ),
    ).toBe(revisionNoticeText("waiting_pull_request"));
  });

  test("is the notice of a failed revision for an item in review", () => {
    expect(
      stallBandTextOf(item("in_review", { run: FAILED_REVISION }), NOW_MS),
    ).toBe("修正できませんでした。PR は依頼の前のままです");
  });

  test("is nothing for an item in review with nothing to tell", () => {
    expect(stallBandTextOf(item("in_review"), NOW_MS)).toBeUndefined();
  });

  test("is nothing for a running item", () => {
    expect(
      stallBandTextOf(item("running", { run: RUN }), NOW_MS),
    ).toBeUndefined();
  });

  test("does not carry the conflict of the pull request", () => {
    expect(
      stallBandTextOf(
        item("in_review", { pullRequestConflicting: true }),
        NOW_MS,
      ),
    ).toBeUndefined();
  });
});

describe("hasStallReason for an item in review", () => {
  test("is true while a change request waits", () => {
    expect(
      hasStallReason(item("in_review", { changeRequestQueued: true })),
    ).toBe(true);
  });

  test("is true after a revision failed", () => {
    const failedRevision = item("in_review", {
      run: { ...RUN, result: "failed", originRunId: "run-0" },
    });

    expect(hasStallReason(failedRevision)).toBe(true);
  });

  test("is false for an item in review with nothing to tell", () => {
    expect(hasStallReason(item("in_review"))).toBe(false);
  });

  test("is true while the pull request conflicts", () => {
    expect(
      hasStallReason(item("in_review", { pullRequestConflicting: true })),
    ).toBe(true);
  });

  test("is true while the pull request conflicts and a change request waits", () => {
    expect(
      hasStallReason(
        item("in_review", {
          pullRequestConflicting: true,
          changeRequestQueued: true,
        }),
      ),
    ).toBe(true);
  });

  test("is false for an item that is not in review whose conflict mark remains", () => {
    expect(
      hasStallReason(item("running", { pullRequestConflicting: true })),
    ).toBe(false);
  });
});

describe("the time zone of the release time", () => {
  const now = Date.parse("2026-12-07T03:30:00.000Z");
  const paused = item("paused", {
    run: {
      ...RUN,
      result: "paused",
      pauseReason: "usage_limit",
      resumesAt: "2026-12-07T05:05:00.000Z",
    },
  });

  test.each([
    ["Tokyo", "Asia/Tokyo", "利用の上限に達しました · 14:05 に解除"],
    ["UTC", "UTC", "利用の上限に達しました · 5:05 に解除"],
  ])(
    "writes the release time in the given time zone (%s)",
    (_case, zone, text) => {
      expect(stallReasonText(paused, now, zone)).toBe(text);
    },
  );
});

// 文の表と、サーバーの種類の並びが、過不足なく同じかを確かめるための、キーの一覧。
// 型の注釈が、足りないキーと余分なキーの両方を、型検査で見つける。
const FAILURE_KINDS: Record<FailureKind, true> = {
  setup_failed: true,
  checks_failed: true,
  missing_trailer: true,
  no_commits: true,
  time_exceeded: true,
  budget_exceeded: true,
  extension_mismatch: true,
  codex_unsupported: true,
  agent_error: true,
  leak_found: true,
  leak_scan_failed: true,
  publish_failed: true,
  worktree_missing: true,
  config_exists: true,
  branch_diverged: true,
  head_changed: true,
  no_result: true,
  no_requirements: true,
  no_design: true,
  conflict_unsupported: true,
  conflict_unresolved: true,
  review_state_unsafe: true,
  sandbox_failed: true,
  services_failed: true,
};

const REPLY_KINDS: Record<EntryReplyKind, true> = {
  fix: true,
  answer: true,
  decline: true,
};

describe("the shared texts", () => {
  test("have a failure sentence for every failure kind and no other", () => {
    expect(Object.keys(FAILURE_LABELS).sort()).toEqual(
      Object.keys(FAILURE_KINDS).sort(),
    );
  });

  test("have a name for every kind of reply and no other", () => {
    expect(Object.keys(REPLY_KIND_LABELS).sort()).toEqual(
      Object.keys(REPLY_KINDS).sort(),
    );
  });

  test.each([
    ["fix", "修正"],
    ["answer", "回答"],
    ["decline", "見送り"],
  ] as const)("names the reply kind %s as %s", (kind, name) => {
    expect(REPLY_KIND_LABELS[kind]).toBe(name);
  });

  test("have a pause sentence for every pause reason that waits for a decision and no other", () => {
    expect(Object.keys(DECISION_PAUSE_TEXTS).sort()).toEqual(
      [...SERVER_DECISION_PAUSE_REASONS].sort(),
    );
  });
});

describe("confidenceLabelText", () => {
  test.each([
    ["high", "確信度: 高"],
    ["medium", "確信度: 中"],
    ["low", "確信度: 低"],
  ] as const)("writes the level %s as %s", (level, text) => {
    expect(confidenceLabelText(level)).toBe(text);
  });
});

describe("attemptText", () => {
  test("counts the attempt", () => {
    expect(attemptText(1)).toBe("1回目");
  });
});

describe("the texts of every stalled item", () => {
  const isStartBlocker = (
    value: string,
  ): value is keyof typeof START_BLOCKER_LABELS =>
    Object.hasOwn(START_BLOCKER_LABELS, value);
  const STOPS = {
    startBlocker: [
      null,
      ...Object.keys(START_BLOCKER_LABELS).filter(isStartBlocker),
    ],
    continuationWait: [null, "held", "update_pending", "usage_limited"],
  } as const;
  const failedRuns = [null, ...SERVER_FAILURE_KINDS].map((failureKind) => ({
    ...RUN,
    result: "failed" as const,
    failureKind,
  }));
  const pausedRuns = combinations({
    pauseReason: PAUSE_REASONS,
    resumeRequested: [false, true],
    stopResume: STOP_RESUME_STATES,
    resumesAt: [null, new Date(NOW_MS + 60_000).toISOString()],
  }).map((pause) => ({ ...RUN, result: "paused" as const, ...pause }));

  // 実行の値は、状態ごとに、文が読むものだけを替える。すべてを掛けると、数が大きくなりすぎるため。
  const ITEMS = [
    ...combinations({
      ...STOPS,
      status: ["failed", "awaiting_input"],
      inputState: ["unanswered", "queued"],
      run: failedRuns,
    }),
    ...combinations({
      ...STOPS,
      status: ["paused"],
      inputState: [null],
      run: pausedRuns,
    }),
    ...combinations({
      ...STOPS,
      status: WORK_ITEM_STATUSES,
      inputState: [null],
      run: [null, RUN],
    }),
  ].map(({ status, ...given }) => item(status, given));

  // 一覧で理由が出て、開いた詳細に何も出ない(またはその逆の)タスクを作らない。
  test("are in the list exactly when they are in the detail", () => {
    expectForEvery(ITEMS, (given) => {
      const row = stallReasonText(given, NOW_MS);
      const band = stallReasonText(given, NOW_MS, undefined, "band");
      return (row === undefined) === (band === undefined)
        ? undefined
        : `row: ${row}, band: ${band}`;
    });
  });

  test("are not hidden by another note of the row", () => {
    expectForEvery(ITEMS, (given) => {
      const reason = stallReasonText(given, NOW_MS);
      const note = rowNoteOf(given, 2, NOW_MS);
      const shown = note?.kind === "text" ? note.text : undefined;
      return reason === undefined || shown === reason
        ? undefined
        : `reason: ${reason}, row: ${shown}`;
    });
  });
});

describe("issueDecidedText", () => {
  test.each([
    ["close", "MCP から元の Issue を閉じるよう依頼しました。"],
    ["keep", "MCP から元の Issue を開いたまま残すと決めました。"],
  ] as const)("says what was chosen over MCP (%s)", (choice, text) => {
    expect(
      issueDecidedText({ status: "done", issueDecidedOverMcp: choice }),
    ).toBe(text);
  });

  test.each([
    ["nothing was chosen", { status: "done", issueDecidedOverMcp: null }],
    ["the field is missing, from an older server", { status: "done" }],
    ["the item is not done", { status: "todo", issueDecidedOverMcp: "keep" }],
    [
      "the item has a reason of its own",
      {
        status: "done",
        doneReason: "no_change_needed",
        issueDecidedOverMcp: "keep",
      },
    ],
  ] as const)("says nothing when %s", (_case, item) => {
    expect(issueDecidedText(item)).toBeUndefined();
  });
});
