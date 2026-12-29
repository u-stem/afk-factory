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

const NOW = new Date("2026-12-25T03:00:00.000Z");
const SINCE = "2026-12-10T03:00:00.000Z";

const FAILED = metrics({
  stoppedRuns: { numerator: 4, denominator: 9 },
  internalErrors: { count: 10, recording: "partial", since: SINCE },
  stopReasons: {
    counts: stopReasonCounts({ checks_failed: 1, no_commits: 3 }),
    awaitedInputCount: 2,
  },
  internalErrorGroups: {
    rows: [{ source: "github", kind: "gh_network", count: 8 }],
    others: { kinds: 2, count: 2 },
  },
});

// 名前、値、棒の長さ。
function shownOf(rows: readonly BoxedRow[]) {
  return rows.map(({ label, value, bar }) => [label, value, bar?.percent]);
}

describe("stopReasonBox", () => {
  test("lists the reasons, the most frequent first, as shares of the runs that stopped", () => {
    expect(shownOf(stopReasonBox(FAILED).rows)).toEqual([
      ["エージェントが何もコミットしませんでした", "3件", 75],
      ["検証が通りませんでした", "1件", 25],
    ]);
  });

  test("says that no run stopped", () => {
    expect(stopReasonBox(emptyMetrics())).toEqual({
      rows: [],
      emptyText: "この期間に止まった実行はありません。",
    });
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
      },
      20,
    ),
  });

  test("gathers the kinds of the requests into the four causes, the most frequent first", () => {
    expect(shownOf(reworkBox(REWORKED).rows)).toEqual([
      ["レビューの指摘", "10回", 50],
      ["ほかの変更との衝突", "5回", 25],
      ["あなたの依頼", "5回", 25],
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
    expect(shownOf(internalErrorBox(FAILED, NOW).rows)).toEqual([
      ["GitHub: gh_network", "8件", 80],
      ["そのほか（2種類）", "2件", 20],
    ]);
  });

  test("subdues only the row of the folded errors", () => {
    expect(
      internalErrorBox(FAILED, NOW)
        .rows.filter((row) => row.subdued === true)
        .map(({ label }) => label),
    ).toEqual(["そのほか（2種類）"]);
  });

  test("says since when there was no error", () => {
    const none = metrics({
      internalErrors: { count: 0, recording: "partial", since: SINCE },
    });
    expect(internalErrorBox(none, NOW)).toEqual({
      rows: [],
      emptyText: "12月10日からの記録に、内部エラーはありません。",
    });
  });
});
