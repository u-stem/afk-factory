import { describe, expect, test } from "bun:test";

import {
  internalErrorBox,
  reworkBox,
  stopReasonBox,
  waitingTimeRows,
} from "@/client/features/stats/lib/failure-breakdown";
import {
  emptyMetrics,
  metrics,
  sendBackMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

const SINCE = "2026-12-10T03:00:00.000Z";

const FAILED = metrics({
  stoppedRuns: { numerator: 4, denominator: 9 },
  internalErrors: { count: 10, recording: "partial", since: SINCE },
  stopReasons: {
    counts: stopReasonCounts({ checks_failed: 1, no_commits: 3 }),
    awaitedInputCount: 2,
    items: [],
  },
  internalErrorGroups: {
    rows: [{ source: "github", kind: "gh_network", count: 8 }],
    others: { kinds: 2, count: 2 },
  },
});

const NOW = new Date("2027-01-02T03:00:00.000Z");

// 名前、値、棒の長さ。
function shownOf(rows: readonly BoxedRow[]) {
  return rows.map(({ label, value, bar }) => [label, value, bar?.percent]);
}

describe("stopReasonBox", () => {
  test("lists the reasons, the most frequent first, as shares of the runs that stopped", () => {
    expect(shownOf(stopReasonBox(FAILED, NOW).rows)).toEqual([
      ["エージェントが何もコミットしませんでした", "3件", 75],
      ["検証が通りませんでした", "1件", 25],
    ]);
  });

  test("says that no run stopped", () => {
    expect(stopReasonBox(emptyMetrics(), NOW)).toEqual({
      rows: [],
      emptyText: "この期間に止まった実行はありません。",
    });
  });

  const item = (
    reason: "no_commits" | "checks_failed",
    runs: number,
    lastStartedAt = "2026-12-31T03:00:00.000Z",
  ) => ({
    reason,
    id: "item-7",
    number: 7,
    title: "Fix the list",
    runs,
    lastStartedAt,
  });
  const rowsWith = (...items: ReturnType<typeof item>[]) =>
    stopReasonBox(
      {
        ...FAILED,
        stopReasons: { ...FAILED.stopReasons, items },
      },
      NOW,
    ).rows;

  test("puts the work items under their reason", () => {
    expect(
      rowsWith(item("no_commits", 3), item("checks_failed", 1)).map((row) =>
        row.items.map(({ id, title }) => [id, title]),
      ),
    ).toEqual([[["item-7", "Fix the list"]], [["item-7", "Fix the list"]]]);
  });

  test.each([
    ["one run", 1, undefined, "AFK-7 · 2026年12月31日"],
    ["several runs", 3, undefined, "AFK-7 · 3件 · 2026年12月31日"],
    ["a run of this year", 1, "2026-12-31T15:30:00.000Z", "AFK-7 · 1月1日"],
  ])("tells when a work item stopped (%s)", (_case, runs, at, note) => {
    expect(
      rowsWith(item("no_commits", runs, at)).flatMap((row) =>
        row.items.map((one) => one.note),
      ),
    ).toEqual([note]);
  });

  test("tells how many runs have no work item in the list", () => {
    expect(
      rowsWith(item("no_commits", 2), item("checks_failed", 1)).map(
        (row) => row.restText,
      ),
    ).toEqual(["ほか1件", undefined]);
  });
});

describe("reworkBox", () => {
  const REWORKED = metrics({
    sendBacks: sendBackMetrics(
      {
        screen: 2,
        conflict: 1,
        auto_conflict: 4,
        review_comment: 1,
        review: 1,
        issue_comment: 1,
        review_finding: 10,
        delegated: 2,
        delegated_conflict: 1,
      },
      20,
    ),
  });

  test("gathers the kinds of the requests into the five causes, the most frequent first", () => {
    expect(shownOf(reworkBox(REWORKED).rows)).toEqual([
      ["レビューの指摘", "10回", 50],
      ["ほかの変更との衝突", "6回", 30],
      ["あなたの依頼", "5回", 25],
      ["MCP からの依頼", "2回", 10],
      ["CI の失敗", "0回", 0],
    ]);
  });

  test("counts the repairs of a failed CI on their own", () => {
    const repaired = metrics({ sendBacks: sendBackMetrics({ auto_ci: 3 }, 3) });
    expect(shownOf(reworkBox(repaired).rows)[0]).toEqual([
      "CI の失敗",
      "3回",
      100,
    ]);
  });

  test("says that nothing was fixed after a pull request", () => {
    expect(reworkBox(emptyMetrics())).toEqual({
      rows: [],
      emptyText: "この期間に始めた修正はありません。",
    });
  });
});

describe("waitingTimeRows", () => {
  test("puts the time to the pull request before the wait for the review", () => {
    const MINUTE = 60_000;
    const timed = metrics({
      medianMsToPullRequest: 27 * MINUTE,
      medianMsInReview: 24 * MINUTE,
    });
    expect(shownOf(waitingTimeRows(timed))).toEqual([
      ["登録から PR まで", "27分", undefined],
      ["PR の確認待ち", "24分", undefined],
    ]);
  });

  test("writes a dash for a time that cannot be given", () => {
    expect(waitingTimeRows(emptyMetrics()).map(({ value }) => value)).toEqual([
      "—",
      "—",
    ]);
  });
});

describe("internalErrorBox", () => {
  test("lists the places and kinds as shares of the errors", () => {
    expect(shownOf(internalErrorBox(FAILED).rows)).toEqual([
      ["GitHub: 接続できませんでした", "8件", 80],
      ["その他（2種類）", "2件", 20],
    ]);
  });

  test("subdues only the row of the folded errors", () => {
    expect(
      internalErrorBox(FAILED)
        .rows.filter((row) => row.subdued === true)
        .map(({ label }) => label),
    ).toEqual(["その他（2種類）"]);
  });

  test("says that there was no error, without the day when the record began", () => {
    const none = metrics({
      internalErrors: { count: 0, recording: "partial", since: SINCE },
    });
    expect(internalErrorBox(none)).toEqual({
      rows: [],
      emptyText: "この期間に内部エラーはありません。",
    });
  });
});
