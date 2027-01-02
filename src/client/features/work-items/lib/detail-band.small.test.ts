import { describe, expect, test } from "bun:test";

import {
  bandFactsOf,
  type BandItem,
  bandOf,
  type BandReasonItem,
  bandSaysFixLimit,
} from "@/client/features/work-items/lib/detail-band";
import type { ChangeRequestStop, WorkItemRunSummary } from "@/shared/api-types";
import { postMergeBandText } from "@/shared/post-merge-text";
import {
  ISSUE_CLOSE_OVER_MCP_TEXT,
  PR_MERGED_DONE_TEXT,
  REREVIEW_KEPT_TEXT,
  stallBandTextOf,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";

// 帯の事実を取り出すタスク。テストごとに、見たい欄だけを上書きする。
function bandItem(overrides: Partial<BandItem> = {}): BandItem {
  return {
    kind: "feature",
    status: "todo",
    startBlocker: null,
    changeRequest: null,
    cancelReason: null,
    inputRequest: null,
    continuationWait: null,
    postMerge: null,
    siblingBlocks: null,
    childrenProgress: null,
    ...overrides,
  };
}

// 帯の文を決めるタスク。テストごとに、見たい欄だけを上書きする。
function reasonItem(overrides: Partial<BandReasonItem> = {}): BandReasonItem {
  return {
    status: "todo",
    startBlocker: null,
    doneReason: null,
    issueClose: null,
    issueDecidedOverMcp: null,
    rereviewPending: null,
    relabelKept: false,
    findingFixWait: null,
    ...overrides,
  };
}

// 帯の事実を取り出す、開いた止まり。事実は、見たい欄だけを上書きする。
function stopWith(
  facts: Partial<NonNullable<NonNullable<BandItem["inputRequest"]>["facts"]>>,
): NonNullable<BandItem["inputRequest"]> {
  return {
    id: "stop-1",
    state: "unanswered",
    failureKind: "checks_failed",
    facts: {
      failedCheck: "test",
      fixCount: 1,
      fixLimit: 2,
      activeMs: 0,
      costUsd: 9.4,
      budgetUsd: 10,
      budgetLow: false,
      fixNotStarted: false,
      headSha: null,
      changes: null,
      uncommitted: null,
      reviewFlags: null,
      ...facts,
    },
    factsUnreadable: false,
    brief: null,
    agentMessage: null,
    agentMessageTruncated: false,
    askedAt: "2026-12-04T01:00:00.000Z",
    note: null,
    answeredAt: null,
    answeredEntry: null,
    completable: false,
    stopKind: null,
  };
}

describe("bandFactsOf", () => {
  test("has no current run while the item waits", () => {
    expect(bandFactsOf(bandItem(), undefined).run).toBeNull();
  });

  test("has no queued request without a change request", () => {
    expect(bandFactsOf(bandItem(), undefined).changeRequestQueued).toBe(false);
  });

  test("has no input state without an input request", () => {
    expect(bandFactsOf(bandItem(), undefined).inputState).toBeNull();
  });

  // 止めているものが `cause` の、並んでいる依頼。
  function requestStoppedBy(
    kind: "screen" | "issue_comment" | "review_finding",
    cause: ChangeRequestStop["cause"] | null,
  ): NonNullable<BandItem["changeRequest"]> {
    return {
      entries: [
        {
          id: "entry-1",
          kind,
          body: "please fix",
          github: null,
          finding: null,
          reply: null,
        },
      ],
      requestedAt: "2026-12-17T00:00:00.000Z",
      willStart: cause === null,
      wait: cause === null ? null : { cause, actor: "factory" },
      outlook: {
        neverStarts: false,
        mayBecomeFindings: false,
        keepsFindingsWaiting: false,
        reviewMayFollow: true,
      },
      askedWait: null,
    };
  }

  test.each([
    [
      "screen",
      "repository_unavailable",
      "リポジトリを使えないためまだ始めません。使えるようになると始めます",
    ],
    [
      "issue_comment",
      "usage_threshold",
      "使用率が新しく着手しない値に達しているためまだ始めません。下がると始めます",
    ],
    [
      "issue_comment",
      "usage_limited",
      "利用の上限に達しているためまだ始めません。解除されると始めます",
    ],
    [
      "review_finding",
      "usage_threshold",
      "使用率が新しく着手しない値に達しているためまだ始めません。下がると始めます",
    ],
    [
      "review_finding",
      "finding_label_unverified",
      "レビューのラベルを確認しています。確認が終わると修正を始めます",
    ],
    ["screen", "held", "更新の準備のためまだ始めません。終わると始めます"],
    [
      "screen",
      "update_pending",
      "新しいバージョンへの更新を待っているためまだ始めません。更新が終わると始めます",
    ],
    ["screen", null, "実行の枠が空いたら修正を始めます"],
  ] as const)(
    "makes the band tell what stops a queued request (%s, %s)",
    (kind, cause, text) => {
      const facts = bandFactsOf(
        bandItem({
          status: "in_review",
          changeRequest: requestStoppedBy(kind, cause),
        }),
        undefined,
      );

      expect(stallBandTextOf(facts, 0)).toBe(text);
    },
  );

  test("takes from the stop whether no fix was started for want of budget", () => {
    expect(
      bandFactsOf(
        bandItem({
          status: "awaiting_input",
          inputRequest: stopWith({ fixNotStarted: true }),
        }),
        undefined,
      ).fixNotStarted,
    ).toBe(true);
  });

  test("does not say that no fix was started when the facts could not be read", () => {
    expect(
      bandFactsOf(
        bandItem({
          status: "awaiting_input",
          inputRequest: { ...stopWith({}), facts: null },
        }),
        undefined,
      ).fixNotStarted,
    ).toBe(false);
  });

  test("names only the siblings that still block the item", () => {
    const sibling = {
      id: "child",
      title: "Child",
      status: "in_review",
      deleted: false,
    } as const;
    const siblingBlocks: BandItem["siblingBlocks"] = {
      blockedBy: [
        { ...sibling, number: 601, merged: true },
        { ...sibling, number: 602, merged: false },
      ],
      blocking: [],
    };

    expect(
      bandFactsOf(bandItem({ siblingBlocks }), undefined).blockedBy,
    ).toEqual([602]);
  });

  test("names no sibling for an item that was not split from another one", () => {
    expect(bandFactsOf(bandItem(), undefined).blockedBy).toBeUndefined();
  });

  test.each<
    [string, Partial<BandItem["childrenProgress"]>, string | undefined]
  >([
    [
      "a failed or canceled sub-item",
      { stalled: true },
      "失敗か中止のサブタスクがあるため、自動では完了にしません",
    ],
    [
      "a sub-item in the trash",
      { trashed: true },
      "ごみ箱のサブタスクがあるため、自動では完了にしません",
    ],
    ["sub-items that all go on", {}, undefined],
  ])(
    "makes the band of a waiting parent tell about %s",
    (_case, problem, text) => {
      const facts = bandFactsOf(
        bandItem({
          status: "awaiting_children",
          childrenProgress: {
            done: 1,
            total: 4,
            stalled: false,
            trashed: false,
            ...problem,
          },
        }),
        undefined,
      );

      expect(stallBandTextOf(facts, 0)).toBe(text);
    },
  );

  test("takes the cancel reason of the item", () => {
    expect(
      bandFactsOf(
        bandItem({ status: "canceled", cancelReason: "issue_closed" }),
        undefined,
      ).cancelReason,
    ).toBe("issue_closed");
  });

  test("takes the post merge problem from the state of a merge check", () => {
    expect(
      bandFactsOf(
        bandItem({ status: "merge_checking", postMerge: "failed" }),
        undefined,
      ).postMergeProblem,
    ).toBe("ci_failed");
  });

  test("makes the band tell that a failed CI of a removed repository is not watched", () => {
    const facts = bandFactsOf(
      bandItem({ status: "merge_checking", postMerge: "failed_unwatched" }),
      undefined,
    );

    expect(stallBandTextOf(facts, 0)).toBe(
      postMergeBandText("ci_failed", true),
    );
  });
});

describe("bandOf", () => {
  const BLOCKED = "no_push";

  // 進まない理由、完了の理由、再レビューの待ちの順に、先にあるものを出す。
  test.each([
    {
      name: "a stall reason",
      band: bandItem({ startBlocker: BLOCKED }),
      reason: reasonItem({ startBlocker: BLOCKED }),
      text: START_BLOCKER_LABELS[BLOCKED],
      label: "進まない理由",
    },
    {
      // 帯の事実は着手できないタスクを言い、完了の理由と再レビューの待ちの事実は、着手できるタスクを言う。
      // 両方が文を持つときに、進まない理由が先に出ることを確かめる。
      name: "the stall reason before a rereview that is pending",
      band: bandItem({ startBlocker: BLOCKED }),
      reason: reasonItem({ rereviewPending: "reply" }),
      text: START_BLOCKER_LABELS[BLOCKED],
      label: "進まない理由",
    },
    {
      name: "a done reason",
      band: bandItem({ status: "done" }),
      reason: reasonItem({ status: "done", doneReason: "pr_merged" }),
      text: PR_MERGED_DONE_TEXT,
      label: "完了の理由",
    },
    {
      name: "a rereview that is kept waiting",
      band: bandItem({ status: "reported" }),
      reason: reasonItem({ status: "reported", relabelKept: true }),
      text: REREVIEW_KEPT_TEXT,
      label: "再レビューの待ち",
    },
    {
      name: "a done item without a reason",
      band: bandItem({ status: "done" }),
      reason: reasonItem({ status: "done" }),
      text: undefined,
      label: "完了の理由",
    },
    {
      name: "a choice about the Issue that was made over MCP",
      band: bandItem({ status: "done" }),
      reason: reasonItem({ status: "done", issueDecidedOverMcp: "close" }),
      text: ISSUE_CLOSE_OVER_MCP_TEXT,
      label: "元の Issue",
    },
    {
      name: "nothing to say",
      band: bandItem(),
      reason: reasonItem(),
      text: undefined,
      label: "再レビューの待ち",
    },
  ])("shows $name", ({ band, reason, text, label }) => {
    expect(bandOf(reason, bandFactsOf(band, undefined), 0)).toEqual({
      text,
      label,
    });
  });
});

describe("bandSaysFixLimit", () => {
  const SUMMARY: WorkItemRunSummary = {
    phase: "fixing",
    fixCount: 2,
    result: "failed",
    failureKind: "checks_failed",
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
  // 実行は要約だけを持てばよいので、事実の `run` を、要約に置き換える。
  const facts = (
    run: WorkItemRunSummary,
    state: "unanswered" | "queued",
    fixLimit: number | undefined,
  ) => ({
    ...bandFactsOf(
      bandItem({
        status: "awaiting_input",
        inputRequest: {
          id: "stop-1",
          state,
          failureKind: "checks_failed",
          facts: null,
          factsUnreadable: false,
          brief: null,
          agentMessage: null,
          agentMessageTruncated: false,
          askedAt: "2026-12-04T01:00:00.000Z",
          note: null,
          answeredAt: null,
          answeredEntry: null,
          completable: false,
          stopKind: null,
        },
      }),
      undefined,
      fixLimit,
    ),
    run,
  });

  test("is true when the band says the limit was reached", () => {
    expect(bandSaysFixLimit(facts(SUMMARY, "unanswered", 2), 0)).toBe(true);
  });

  test("is false while fixes are left", () => {
    expect(
      bandSaysFixLimit(facts({ ...SUMMARY, fixCount: 1 }, "unanswered", 2), 0),
    ).toBe(false);
  });

  test("is false when the limit is not known", () => {
    expect(bandSaysFixLimit(facts(SUMMARY, "unanswered", undefined), 0)).toBe(
      false,
    );
  });

  test("is false when the band says that no fix was started", () => {
    expect(
      bandSaysFixLimit(
        {
          ...facts({ ...SUMMARY, fixCount: 1 }, "unanswered", 2),
          fixNotStarted: true,
        },
        0,
      ),
    ).toBe(false);
  });

  test("is false when the band says something else", () => {
    expect(bandSaysFixLimit(facts(SUMMARY, "queued", 2), 0)).toBe(false);
  });

  test("is false when the band has no text", () => {
    expect(bandSaysFixLimit(bandFactsOf(bandItem(), undefined, 2), 0)).toBe(
      false,
    );
  });
});

describe("the band of an item that waits to go on", () => {
  test.each<[string, BandItem["continuationWait"], string]>([
    ["a slot", null, "実行の枠が空いたら続きを始めます"],
    [
      "an update",
      "update_pending",
      "新しいバージョンへの更新を待っているため続きはまだ始めません。更新が終わると始めます",
    ],
  ])("tells that it waits for %s", (_case, continuationWait, text) => {
    const item = bandItem({
      status: "awaiting_input",
      inputRequest: { ...stopWith({}), state: "queued" },
      continuationWait,
    });

    expect(
      bandOf(
        reasonItem({ status: "awaiting_input" }),
        bandFactsOf(item, undefined),
        0,
      ),
    ).toEqual({ text, label: "進まない理由" });
  });
});
