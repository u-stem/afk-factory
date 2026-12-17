import { describe, expect, test } from "bun:test";

import {
  bandFactsOf,
  type BandItem,
  bandOf,
  type BandReasonItem,
} from "@/client/features/work-items/lib/detail-band";
import {
  PR_MERGED_DONE_TEXT,
  REREVIEW_KEPT_TEXT,
  START_BLOCKER_LABELS,
} from "@/shared/run-labels";

// 帯の事実を取り出す項目。テストごとに、見たい欄だけを上書きする。
function bandItem(overrides: Partial<BandItem> = {}): BandItem {
  return {
    kind: "feature",
    status: "todo",
    startBlocker: null,
    changeRequest: null,
    cancelReason: null,
    inputRequest: null,
    postMerge: null,
    ...overrides,
  };
}

// 帯の文を決める項目。テストごとに、見たい欄だけを上書きする。
function reasonItem(overrides: Partial<BandReasonItem> = {}): BandReasonItem {
  return {
    status: "todo",
    startBlocker: null,
    doneReason: null,
    issueClose: null,
    rereviewPending: null,
    relabelKept: false,
    findingFixWait: null,
    ...overrides,
  };
}

describe("bandFactsOf", () => {
  test("has no current run while the item waits", () => {
    expect(bandFactsOf(bandItem(), undefined, undefined).run).toBeNull();
  });

  test("has no queued request without a change request", () => {
    expect(
      bandFactsOf(bandItem(), undefined, undefined).changeRequestQueued,
    ).toBe(false);
  });

  test("has no input state without an input request", () => {
    expect(bandFactsOf(bandItem(), undefined, undefined).inputState).toBeNull();
  });

  test("takes the post merge problem from the state of a merge check", () => {
    expect(
      bandFactsOf(
        bandItem({ status: "merge_checking", postMerge: "failed" }),
        undefined,
        undefined,
      ).postMergeProblem,
    ).toBe("ci_failed");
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
      name: "nothing to say",
      band: bandItem(),
      reason: reasonItem(),
      text: undefined,
      label: "再レビューの待ち",
    },
  ])("shows $name", ({ band, reason, text, label }) => {
    expect(bandOf(reason, bandFactsOf(band, undefined, undefined), 0)).toEqual({
      text,
      label,
    });
  });
});
