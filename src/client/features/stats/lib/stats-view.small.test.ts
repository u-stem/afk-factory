import { describe, expect, test } from "bun:test";

import {
  bucket,
  emptyMetrics,
  metrics,
  metricsBucket,
  reviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import { NO_VALUE } from "@/client/features/stats/lib/stat-format";
import {
  TREND_METRIC_IDS,
  type TrendMetricId,
} from "@/client/features/stats/lib/stats-chart";
import type { StatsScope } from "@/client/features/stats/lib/stats-scope";
import { statTile, tileName } from "@/client/features/stats/lib/stats-view";
import type { Metrics, MetricsSeries } from "@/shared/api-types";

// 区切りは、大きな数字の値には関わらない。値の試験は区切りのない並びで行い、小さな推移の試験だけが並びを渡す。
const NO_BUCKETS: MetricsSeries = { by: "day", buckets: [] };

function tileOf(
  id: TrendMetricId,
  numbers: Metrics = metrics(),
  series: MetricsSeries = NO_BUCKETS,
  scope: StatsScope = {},
) {
  return statTile(id, { metrics: numbers, series, scope });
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
    ["costUsdPerMerge", ["マージ1件あたりの費用", "$2.31", "実装のみ"]],
    ["postMergeCiFailures", ["マージ後の CI 失敗", "0 / 3", "PR"]],
    ["costUsdPerReview", ["レビュー1回あたりの費用", "$0.50", "レビュー14回"]],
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

  test("tells which numbers count the whole factory while narrowed", () => {
    const details = TREND_METRIC_IDS.filter((id) => {
      const before = tileOf(id, FULL).detail;
      const { detail } = tileOf(id, FULL, NO_BUCKETS, { product: "none" });
      return before !== detail && detail === "ファクトリー全体";
    });
    expect(details).toEqual(["internalErrors", "unexpectedStops"]);
  });

  test("tells it even when nothing was recorded", () => {
    const none = metrics({
      internalErrors: { count: null, recording: "none", since: null },
    });
    const { value, detail } = tileOf("internalErrors", none, NO_BUCKETS, {
      repository: "a/b",
    });
    expect([textOf(value), detail]).toEqual(["記録なし", "ファクトリー全体"]);
  });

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

  test("shows only the count when a part of the period has a record", () => {
    const partial = metrics({
      internalErrors: {
        count: 10,
        recording: "partial",
        since: "2026-12-10T03:00:00.000Z",
      },
    });
    expect(shownOf("internalErrors", partial)).toEqual([
      "内部エラー",
      "10件",
      undefined,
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
