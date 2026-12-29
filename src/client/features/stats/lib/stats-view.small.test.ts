import { describe, expect, test } from "bun:test";

import {
  bucket,
  emptyMetrics,
  metrics,
  metricsBucket,
  prePrReviewMetrics,
  reviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  TREND_METRIC_IDS,
  type TrendMetricId,
} from "@/client/features/stats/lib/stats-chart";
import {
  costDetails,
  type DetailColumns,
  failureDetails,
  statTile,
  tileName,
} from "@/client/features/stats/lib/stats-view";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { stopReasonCounts } from "@/shared/metrics-failures.test-support";

// 区切りは、大きな数字の値には関わらない。値の試験は区切りのない並びで行い、小さな推移の試験だけが並びを渡す。
const NO_BUCKETS: MetricsSeries = { by: "day", buckets: [] };

const NOW = new Date("2026-12-25T03:00:00.000Z");

function tileOf(
  id: TrendMetricId,
  numbers: Metrics = metrics(),
  series: MetricsSeries = NO_BUCKETS,
) {
  return statTile(id, { metrics: numbers, series }, NOW);
}

function textOf(value: readonly { readonly text: string }[]): string {
  return value.map((part) => part.text).join("");
}

// 名前、値、小さな行。
function shownOf(id: TrendMetricId, numbers?: Metrics, series?: MetricsSeries) {
  const { label, value, detail } = tileOf(id, numbers, series);
  return [label, textOf(value), detail];
}

// 報告を残したレビューがある期間のレビューの数字。割合の分母は12で、レビューの回数より小さい。
const REVIEWS = reviewMetrics({
  count: 14,
  costUsdPerReview: 0.5,
  costUsdPerExecutedReview: 0.8,
  costUsdPerReadOnlyReview: 0.3,
  withoutFindings: { numerator: 7, denominator: 12 },
  withMust: { numerator: 5, denominator: 12 },
});

describe("statTile", () => {
  const FULL = metrics({
    laterDefects: { numerator: 2, denominator: 10 },
    reviews: REVIEWS,
  });

  test.each([
    ["mergedCount", ["マージした PR", "10", "閉じた PR 2"]],
    [
      "mergedUntouched",
      ["人の手を入れずにマージ", "67%", "PR 8\u00a0/\u00a012"],
    ],
    ["laterDefects", ["後からの不具合", "20%", "PR 2\u00a0/\u00a010"]],
    ["costUsdPerMerge", ["マージ1件あたりの費用", "$2.31", "マージ10件"]],
    ["postMergeCiFailures", ["マージ後の CI 失敗", "0 / 3", "PR"]],
    ["costUsdPerReview", ["レビュー1回あたりの費用", "$0.50", undefined]],
    [
      "withoutFindings",
      ["指摘のないレビュー", "58%", "レビュー 7\u00a0/\u00a012"],
    ],
    ["withMust", ["MUST のあるレビュー", "42%", "レビュー 5\u00a0/\u00a012"]],
    ["stoppedRuns", ["止まった実行", "7%", "実行 1\u00a0/\u00a014"]],
    ["medianMsInReview", ["確認待ちの時間の中央値", "1時間30分", undefined]],
  ] as const)(
    "shows the name, the value and the small line (%s)",
    (id, shown) => {
      expect(shownOf(id, FULL)).toEqual([...shown]);
    },
  );

  test("shows a small base as a count and names only what was counted", () => {
    const few = metrics({ stoppedRuns: { numerator: 2, denominator: 3 } });
    expect(shownOf("stoppedRuns", few)).toEqual([
      "止まった実行",
      "2 / 3",
      "実行",
    ]);
  });

  test("shows the total cost with the cost of a day of the period", () => {
    const month: MetricsSeries = {
      by: "week",
      buckets: [
        metricsBucket("2026-12-01", "2026-12-07"),
        metricsBucket("2026-12-08", "2026-12-10"),
      ],
    };
    const spent = metrics({
      spending: {
        totalUsd: 2272.5,
        byWork: {
          implementation: 2272.5,
          review: 0,
          investigation: 0,
          audit: 0,
        },
      },
    });
    expect(shownOf("totalCost", spent, month)).toEqual([
      "費用の合計",
      "$2,273",
      "1日あたり $227",
    ]);
  });

  test("leaves out the cost of a day without a period to divide by", () => {
    expect(shownOf("totalCost")).toEqual(["費用の合計", "$21.50", undefined]);
  });

  test("shows zero merges and no cost as zero, not as a dash", () => {
    const none = emptyMetrics();
    expect([
      textOf(tileOf("mergedCount", none).value),
      textOf(tileOf("totalCost", none).value),
    ]).toEqual(["0", "$0.00"]);
  });

  test.each([
    "mergedUntouched",
    "laterDefects",
    "postMergeCiFailures",
    "costUsdPerMerge",
    "costUsdPerReview",
    "withoutFindings",
    "withMust",
    "stoppedRuns",
    "medianMsInReview",
  ] as const)(
    "shows a dash without a line under it when it cannot be given (%s)",
    (id) => {
      const { value, detail } = tileOf(id, emptyMetrics());
      expect([value, detail]).toEqual([NO_VALUE, undefined]);
    },
  );

  test("tells how much of the period has a record", () => {
    const partial = metrics({
      internalErrors: {
        count: 10,
        recording: "partial",
        since: "2026-12-10T03:00:00.000Z",
      },
    });
    expect(shownOf("internalErrors", partial)).toEqual([
      "内部エラー",
      "10件以上",
      "12月10日からの記録",
    ]);
  });

  test("shows a number without a record like one that cannot be given", () => {
    const unrecorded = metrics({
      unexpectedStops: {
        count: null,
        recording: "none",
        since: "2026-12-10T03:00:00.000Z",
      },
    });
    expect(tileOf("unexpectedStops", unrecorded).value).toEqual([
      { text: "記録なし", kind: "none" },
    ]);
  });

  test("keeps the id of every number that can be charted", () => {
    expect(TREND_METRIC_IDS.map((id) => tileOf(id).id)).toEqual([
      ...TREND_METRIC_IDS,
    ]);
  });
});

// まとまりを、鍵で取り出す。列の並びは、並びの試験だけが見る。
function groupOf(columns: DetailColumns, id: string) {
  return columns.flat().find((group) => group.id === id);
}

function pairsOf(columns: DetailColumns, id: string) {
  return groupOf(columns, id)?.rows.map((row) => [row.label, row.value]);
}

function titlesOf(columns: DetailColumns) {
  return columns.map((groups) => groups.map((group) => group.title));
}

describe("costDetails", () => {
  const m = metrics({
    spending: {
      totalUsd: 200,
      byWork: { implementation: 120, review: 60, investigation: 0, audit: 20 },
    },
    reviews: REVIEWS,
    prePrReviews: prePrReviewMetrics({ costUsdPerReview: 1.25 }),
  });

  test("puts the kinds of work on the left and the cost of one review on the right", () => {
    expect(titlesOf(costDetails(m))).toEqual([
      ["作業の種類ごとの費用"],
      ["1回あたりの費用"],
    ]);
  });

  test("writes the cost of each kind of work, with nothing spent as zero", () => {
    expect(pairsOf(costDetails(m), "spending")).toEqual([
      ["実装", "$120.00"],
      ["レビュー", "$60.00"],
      ["調査", "$0.00"],
      ["監査", "$20.00"],
    ]);
  });

  test("draws the share of each kind of work in the total", () => {
    expect(
      groupOf(costDetails(m), "spending")?.rows.map((row) => row.bar),
    ).toEqual([
      shareBar(120, 200),
      shareBar(60, 200),
      shareBar(0, 200),
      shareBar(20, 200),
    ]);
  });

  test("writes the cost of one review by its kind", () => {
    expect(pairsOf(costDetails(m), "costPerReview")).toEqual([
      ["コードを動かしたレビューの費用", "$0.80"],
      ["読むだけのレビューの費用", "$0.30"],
      ["PR 前のレビュー1回あたりの費用", "$1.25"],
    ]);
  });
});

describe("the small trend of a tile", () => {
  const days: MetricsSeries = {
    by: "day",
    buckets: [
      bucket("2026-12-11", "2026-12-11", 2, 1),
      bucket("2026-12-12", "2026-12-12", 4, 2),
      bucket("2026-12-13", "2026-12-13", 0, 0),
    ],
  };

  test("draws a count as mini bars", () => {
    expect(tileOf("mergedUntouched", metrics(), days).sparkline).toEqual({
      form: "bars",
      heights: [50, 100, 0],
    });
  });

  test.each(["medianMsInReview", "costUsdPerMerge"] as const)(
    "draws an average as a line (%s)",
    (id) => {
      expect(tileOf(id, metrics(), days).sparkline?.form).toBe("line");
    },
  );

  test("draws nothing with fewer than two buckets that have a value", () => {
    const one: MetricsSeries = {
      by: "day",
      buckets: [
        metricsBucket("2026-12-12", "2026-12-12"),
        metricsBucket("2026-12-13", "2026-12-13", { costUsdPerMerge: 1 }),
      ],
    };
    expect(tileOf("costUsdPerMerge", metrics(), one).sparkline).toBeUndefined();
  });
});

describe("tileName", () => {
  test("joins the label, the value and the small line", () => {
    expect(tileName(tileOf("mergedUntouched"))).toBe(
      "人の手を入れずにマージ 67% PR 8\u00a0/\u00a012",
    );
  });

  test("leaves out the small line when there is none", () => {
    expect(tileName(tileOf("costUsdPerReview"))).toBe(
      "レビュー1回あたりの費用 —",
    );
  });
});

describe("failureDetails", () => {
  const SINCE = "2026-12-10T03:00:00.000Z";
  const FAILED = metrics({
    stoppedRuns: { numerator: 4, denominator: 9 },
    internalErrors: { count: 10, recording: "partial", since: SINCE },
    unexpectedStops: { count: null, recording: "none", since: SINCE },
    stopReasons: {
      counts: stopReasonCounts({ checks_failed: 3, paused_without_failure: 1 }),
      awaitedInputCount: 2,
    },
    internalErrorGroups: {
      rows: [{ source: "github", kind: "gh_network", count: 8 }],
      others: { kinds: 2, count: 2 },
    },
  });

  function rowsOf(columns: DetailColumns) {
    return columns.map((groups) =>
      groups.flatMap((group) =>
        group.rows.map((one) => [one.label, one.value, one.bar?.percent]),
      ),
    );
  }

  test("splits the failures by reason and the errors by source and kind, with the flow below", () => {
    expect(rowsOf(failureDetails(FAILED, NOW))).toEqual([
      [
        ["検証が通りませんでした", "3件", 75],
        ["失敗せずに一時停止", "1件", 25],
        ["このうち入力待ちになった実行", "2件", undefined],
        ["登録から PR までの時間の中央値", "42分", undefined],
        ["直しの回数の平均", "0.5", undefined],
        ["やり直した回数", "1", undefined],
        ["マージ1件あたりの動いていた時間", "18分", undefined],
      ],
      [
        ["GitHub: gh_network", "8件", 80],
        ["そのほか（2種類）", "2件", 20],
      ],
    ]);
  });

  test("subdues only the row of the folded errors", () => {
    expect(
      failureDetails(FAILED, NOW)
        .flat()
        .flatMap((group) => group.rows)
        .filter((one) => one.subdued === true)
        .map((one) => one.label),
    ).toEqual(["そのほか（2種類）"]);
  });

  test("says there was nothing in a period with a record", () => {
    expect(
      failureDetails(emptyMetrics(), NOW)
        .flat()
        .map((group) => group.emptyText),
    ).toEqual([
      "この期間に作業の失敗か停止はありません。",
      undefined,
      "この期間に内部エラーはありません。",
    ]);
  });

  test("writes dashes for the numbers of the flow that cannot be given", () => {
    expect(pairsOf(failureDetails(emptyMetrics(), NOW), "flow")).toEqual([
      ["登録から PR までの時間の中央値", "—"],
      ["直しの回数の平均", "—"],
      ["やり直した回数", "0"],
      ["マージ1件あたりの動いていた時間", "—"],
    ]);
  });
});
