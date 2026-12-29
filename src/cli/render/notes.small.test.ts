import { describe, expect, test } from "bun:test";

import { NOW, summary, TIME_ZONE } from "@/cli/fakes.test-support";
import { pauseText, phaseText, rowNote } from "@/cli/render/notes";
import type { WorkItemSummary } from "@/shared/api-types";

const ENV = { now: NOW, timeZone: TIME_ZONE };

type RunSummary = NonNullable<WorkItemSummary["run"]>;

function runSummary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    phase: "implementing",
    fixCount: 0,
    result: "running",
    failureKind: null,
    limitStop: null,
    startedAt: "2026-12-07T03:00:00.000Z",
    prNumber: null,
    prUrl: null,
    pauseReason: null,
    resumeRequested: false,
    activeMs: 8 * 60_000,
    pausedMs: 0,
    resumesAt: null,
    stopResume: "none",
    originRunId: null,
    ...overrides,
  };
}

describe("rowNote", () => {
  test.each<[string, WorkItemSummary, string | undefined]>([
    [
      "the start time of an item that waits for it",
      summary({
        startBlocker: "scheduled",
        startAfter: "2026-12-24T08:00:00.000Z",
      }),
      "12月24日 17:00 から",
    ],
    [
      "the start time before the change of the issue",
      summary({
        startBlocker: "scheduled",
        startAfter: "2026-12-24T08:00:00.000Z",
        issueChanged: true,
      }),
      "12月24日 17:00 から · 元の Issue が変わりました",
    ],
    [
      "the start time after what a person has to decide",
      summary({
        startBlocker: "no_product",
        startAfter: "2026-12-24T08:00:00.000Z",
      }),
      "プロダクトを選んでください · 12月24日 17:00 から",
    ],
    [
      "the start time of an item on hold",
      summary({ status: "on_hold", startAfter: "2026-12-24T08:00:00.000Z" }),
      "12月24日 17:00 から",
    ],
    [
      "nothing for a start time that passed",
      summary({ startAfter: "2026-12-04T08:00:00.000Z" }),
      undefined,
    ],
    [
      "the phase and the time of a running item",
      summary({ status: "running", run: runSummary() }),
      "実装 · 30分",
    ],
    [
      "the fix count and the time after the pauses of a running item",
      summary({
        status: "running",
        run: runSummary({ phase: "fixing", fixCount: 2, pausedMs: 60_000 }),
      }),
      "直し 2 · 29分",
    ],
    [
      "the pull request of an item in review",
      summary({
        status: "in_review",
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12",
    ],
    [
      "the revision mark before the phase of a running revision",
      summary({
        status: "running",
        run: runSummary({
          originRunId: "0192ce07-0000-7000-8000-00000000000a",
        }),
      }),
      "修正 · 実装 · 30分",
    ],
    [
      "that a change request waits after the pull request",
      summary({
        status: "in_review",
        changeRequestQueued: true,
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12 · 修正待ち",
    ],
    [
      "that the pull request conflicts after the pull request",
      summary({
        status: "in_review",
        pullRequestConflicting: true,
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12 · 衝突しています",
    ],
    [
      "that the CI of the pull request failed after the pull request",
      summary({
        status: "in_review",
        pullRequestCiFailed: true,
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12 · CI が失敗しています",
    ],
    [
      "the caution right after the pull request",
      summary({
        status: "in_review",
        cautioned: true,
        pullRequestConflicting: true,
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12 · 注意が必要な変更あり · 衝突しています",
    ],
    [
      "the result of a reported investigation",
      summary({ kind: "investigation", status: "reported" }),
      "調査の結果が出ました",
    ],
    [
      "the result, not a conflict, of a reported investigation that carries a conflict mark",
      summary({
        kind: "investigation",
        status: "reported",
        pullRequestConflicting: true,
      }),
      "調査の結果が出ました",
    ],
    [
      "what a reported review waits for instead of its result",
      summary({
        kind: "review",
        status: "reported",
        findingFixWait: "fix_running",
      }),
      "指摘を直しています",
    ],
    [
      "the item whose fix a reported review waits for",
      summary({
        kind: "review",
        status: "reported",
        findingFixWait: "fix_queued",
        findingFixOrigin: { id: "origin", number: 125 },
      }),
      "AFK-125 の修正を待っています",
    ],
    [
      "the failure of a failed item",
      summary({
        status: "failed",
        run: runSummary({ result: "failed", failureKind: "checks_failed" }),
      }),
      "検証が通りませんでした",
    ],
    [
      "the failure of the stopped run of an item that waits for an answer",
      summary({
        status: "awaiting_input",
        inputState: "unanswered",
        run: runSummary({ result: "failed", failureKind: "checks_failed" }),
      }),
      "検証が通りませんでした",
    ],
    [
      "that an item that a person answered waits for a slot",
      summary({
        status: "awaiting_input",
        inputState: "queued",
        run: runSummary({ result: "failed", failureKind: "checks_failed" }),
      }),
      "続きを待っています",
    ],
    [
      "the start blocker of a todo item",
      summary({ status: "todo", startBlocker: "no_product" }),
      "プロダクトを選んでください",
    ],
    [
      "the stage and the active time of an item the user paused",
      summary({
        status: "paused",
        run: runSummary({ result: "paused", pauseReason: "user" }),
      }),
      "実装 · 8分",
    ],
    [
      "the release time of a usage limit",
      summary({
        status: "paused",
        run: runSummary({
          result: "paused",
          pauseReason: "usage_limit",
          resumesAt: "2026-12-07T05:05:00.000Z",
        }),
      }),
      "利用の上限に達しました · 14:05 に解除",
    ],
    [
      "that the Issue changed, when the item has nothing else to say",
      summary({ status: "todo", issueChanged: true }),
      "元の Issue が変わりました",
    ],
    [
      "that the CI failed after the merge, after the pull request",
      summary({
        status: "merge_checking",
        postMergeProblem: "ci_failed",
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12 · マージの後の CI が失敗しました",
    ],
    [
      "that the Issue changed after the pull request of an item in review",
      summary({
        status: "in_review",
        issueChanged: true,
        run: runSummary({
          result: "succeeded",
          prNumber: 12,
          prUrl: "https://github.com/acme/web/pull/12",
        }),
      }),
      "PR #12 · 元の Issue が変わりました",
    ],
    [
      "that the Issue changed after the phase of a running item",
      summary({ status: "running", issueChanged: true, run: runSummary() }),
      "実装 · 30分 · 元の Issue が変わりました",
    ],
    [
      "that the Issue changed after the reason that an item does not go on",
      summary({
        status: "failed",
        issueChanged: true,
        run: runSummary({ result: "failed", failureKind: "checks_failed" }),
      }),
      "検証が通りませんでした · 元の Issue が変わりました",
    ],
    [
      "nothing for a running item without a run",
      summary({ status: "running" }),
      undefined,
    ],
    [
      "nothing for a todo item the factory can start",
      summary({ status: "todo" }),
      undefined,
    ],
    ["nothing for a done item", summary({ status: "done" }), undefined],
  ])("adds %s", (_case, item, expected) => {
    expect(rowNote(item, ENV)).toBe(expected);
  });
});

describe("pauseText", () => {
  test("says the release time of a usage limit", () => {
    const run = runSummary({
      pauseReason: "usage_limit",
      resumesAt: "2026-12-07T05:05:00.000Z",
    });

    expect(pauseText(run, ENV)).toBe("利用の上限に達しました · 14:05 に解除");
  });
});

describe("phaseText", () => {
  test("adds the number of fixes to the fix phase", () => {
    expect(phaseText({ phase: "fixing", fixCount: 1 }, "feature")).toBe(
      "直し 1",
    );
  });

  test("adds no number to the fix phase before a counted fix", () => {
    expect(phaseText({ phase: "fixing", fixCount: 0 }, "feature")).toBe("直し");
  });

  test("names the investigation phase of an investigation", () => {
    expect(
      phaseText({ phase: "implementing", fixCount: 0 }, "investigation"),
    ).toBe("調査");
  });

  test("names the other phases", () => {
    expect(phaseText({ phase: "verifying", fixCount: 0 }, "feature")).toBe(
      "検証",
    );
  });
});
