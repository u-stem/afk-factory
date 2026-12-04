import { describe, expect, test } from "bun:test";

import type {
  WorkItemRunSummary,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import {
  attemptText,
  phaseText,
  rowNoteOf,
  RUN_RESULT_LABELS,
  startBlockerText,
} from "@/client/features/work-items/lib/run-labels";

const RUN: WorkItemRunSummary = {
  phase: "implementing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  startedAt: "2026-12-04T01:00:00.000Z",
  prNumber: null,
  prUrl: null,
  pauseReason: null,
  resumeRequested: false,
  pausedMs: 0,
};

function item(
  status: WorkItemStatus,
  overrides: Partial<Pick<WorkItemSummary, "run" | "startBlocker">> = {},
): Pick<WorkItemSummary, "status" | "run" | "startBlocker"> {
  return { status, run: null, startBlocker: null, ...overrides };
}

describe("phaseText", () => {
  test.each([
    ["preparing", "準備"],
    ["implementing", "実装"],
    ["verifying", "検証"],
    ["publishing", "PR"],
  ] as const)("names the phase (%s)", (phase, expected) => {
    expect(phaseText(phase, 0, 2)).toBe(expected);
  });

  test("adds the count and the limit while fixing", () => {
    expect(phaseText("fixing", 1, 2)).toBe("直し 1/2");
  });

  test("adds only the count while fixing when the limit is unknown", () => {
    expect(phaseText("fixing", 1, undefined)).toBe("直し 1");
  });
});

describe("attemptText", () => {
  test("counts the attempt", () => {
    expect(attemptText(1)).toBe("1 回目");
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

describe("startBlockerText", () => {
  test("tells why the factory cannot start a todo item", () => {
    expect(
      startBlockerText({ status: "todo", startBlocker: "no_product" }),
    ).toBe("プロダクトを選んでください");
  });

  test.each<[string, Parameters<typeof startBlockerText>[0]]>([
    [
      "a todo item the factory can start",
      { status: "todo", startBlocker: null },
    ],
    [
      "an item that is not todo",
      { status: "failed", startBlocker: "no_product" },
    ],
  ])("tells nothing (%s)", (_case, target) => {
    expect(startBlockerText(target)).toBeUndefined();
  });
});

describe("rowNoteOf", () => {
  test("adds nothing to a paused row", () => {
    expect(rowNoteOf(item("paused", { run: RUN }), 2)).toBeUndefined();
  });

  test("shows the phase and the start of a running item", () => {
    const running = item("running", {
      run: { ...RUN, phase: "fixing", fixCount: 2 },
    });

    expect(rowNoteOf(running, 3)).toEqual({
      kind: "progress",
      phase: "直し 2/3",
      startedAt: "2026-12-04T01:00:00.000Z",
    });
  });

  test.each(["in_review", "done", "canceled"] as const)(
    "links the pull request of an item that has one (%s)",
    (status) => {
      const withPullRequest = item(status, {
        run: {
          ...RUN,
          result: "succeeded",
          prNumber: 34,
          prUrl: "https://github.com/example/repo/pull/34",
        },
      });

      expect(rowNoteOf(withPullRequest, 2)).toEqual({
        kind: "pull_request",
        text: "PR #34",
        url: "https://github.com/example/repo/pull/34",
      });
    },
  );

  test.each([
    ["setup_failed", "準備のコマンドが通りませんでした"],
    ["checks_failed", "検証が通りませんでした"],
    ["missing_trailer", "Co-Authored-By の行がないコミットが残りました"],
    ["no_commits", "エージェントが何もコミットしませんでした"],
    ["time_exceeded", "時間の上限に達しました"],
    ["budget_exceeded", "金額の上限に達しました"],
    [
      "extension_mismatch",
      "エージェントが読んだ拡張が、渡したものと違いました",
    ],
    ["agent_error", "エージェントが途中で止まりました"],
    ["publish_failed", "push か PR の作成が通りませんでした"],
    ["usage_limited", "利用の上限に達しました"],
    ["interrupted", "ファクトリーが止まりました"],
  ] as const)("tells why a failed item failed (%s)", (failureKind, text) => {
    const failed = item("failed", {
      run: { ...RUN, result: "failed", failureKind },
    });

    expect(rowNoteOf(failed, 2)).toEqual({ kind: "text", text });
  });

  test.each([
    ["no_product", "プロダクトを選んでください"],
    ["no_repository", "プロダクトにリポジトリがありません"],
    ["repository_not_chosen", "リポジトリを選んでください"],
    ["missing_config", ".afk-factory/config.json がありません"],
  ] as const)(
    "tells why the factory cannot start a todo item (%s)",
    (startBlocker, text) => {
      const blocked = item("todo", { startBlocker });

      expect(rowNoteOf(blocked, 2)).toEqual({ kind: "text", text });
    },
  );

  test.each([
    ["a todo item the factory can start", item("todo")],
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
    ["a canceled item without a run", item("canceled")],
  ])("adds nothing (%s)", (_case, target) => {
    expect(rowNoteOf(target, 2)).toBeUndefined();
  });
});
