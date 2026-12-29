import { describe, expect, test } from "bun:test";

import {
  bucket,
  metricsBucket,
  reviewBucket,
  reviewMetrics,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  axisScale,
  MIN_CHART_TOP,
  niceTop,
  parseTrendMetric,
  TREND_METRIC_IDS,
  trendFormOf,
  trendMetricChangeHandler,
  trendModel,
  trendTitle,
  trendValues,
} from "@/client/features/stats/lib/stats-chart";
import type { MetricsSeries } from "@/shared/api-types";

const DAYS: MetricsSeries = {
  by: "day",
  buckets: [
    bucket("2026-12-11", "2026-12-11", 0, 0),
    bucket("2026-12-12", "2026-12-12", 3, 2),
    bucket("2026-12-13", "2026-12-13", 1, 0),
  ],
};

const WEEKS: MetricsSeries = {
  by: "week",
  buckets: [
    bucket("2026-11-23", "2026-11-29", 6, 4),
    bucket("2026-11-30", "2026-12-06", 8, 5),
    bucket("2026-12-07", "2026-12-13", 2, 2),
  ],
};

const TODAY = "2026-12-13";

// 何も数えていない区切り。時間も費用も出せず、実行も始めていない。
const NOTHING: MetricsSeries = {
  by: "day",
  buckets: [metricsBucket("2026-12-13", "2026-12-13")],
};

function barsOf(
  series: MetricsSeries,
  metric: Parameters<typeof trendModel>[2],
) {
  const model = trendModel(series, TODAY, metric);
  if (model.form !== "bars") throw new Error("Expected bars");
  return model;
}

function lineOf(
  series: MetricsSeries,
  metric: Parameters<typeof trendModel>[2],
) {
  const model = trendModel(series, TODAY, metric);
  if (model.form !== "line") throw new Error("Expected a line");
  return model;
}

describe("niceTop", () => {
  test.each([
    ["nothing", 0, 4],
    ["below the minimum", 3, 4],
    ["the minimum", 4, 4],
    ["an odd count rounds up to the even number", 5, 6],
    ["an even count stays", 8, 8],
    ["nine", 9, 10],
    ["twenty", 20, 20],
    ["above twenty rounds up to a multiple of ten", 21, 30],
    ["a multiple of ten stays", 40, 40],
    ["thirty-seven", 37, 40],
  ])("rounds up %s", (_case, tallest, top) => {
    expect(niceTop(tallest)).toBe(top);
  });
});

describe("axisScale of counts", () => {
  test("uses the nice top of the tallest bar", () => {
    expect(axisScale("count", 9)).toEqual({
      top: 10,
      middle: 5,
      labels: { top: "10", middle: "5", zero: "0" },
    });
  });

  test("keeps the minimum top while nothing is counted", () => {
    expect(axisScale("count", 0).top).toBe(MIN_CHART_TOP);
  });
});

describe("axisScale of dollars", () => {
  test.each([
    ["nothing", 0, 0.4, "$0.40", "$0.20"],
    ["the minimum", 0.4, 0.4, "$0.40", "$0.20"],
    ["just above the minimum", 0.41, 0.5, "$0.50", "$0.25"],
    ["five tenths", 0.5, 0.5, "$0.50", "$0.25"],
    ["just above five tenths", 0.51, 1, "$1", "$0.50"],
    ["one", 1, 1, "$1", "$0.50"],
    ["one and a half", 1.5, 2, "$2", "$1"],
    ["two thirty-one", 2.314, 4, "$4", "$2"],
    ["four and a half", 4.5, 5, "$5", "$2.50"],
    ["just above five", 5.1, 10, "$10", "$5"],
    ["twelve", 12, 20, "$20", "$10"],
    ["a thousand", 1800, 2000, "$2,000", "$1,000"],
  ])("tops %s", (_case, max, top, topLabel, middleLabel) => {
    const scale = axisScale("usd", max);
    expect([scale.top, scale.labels.top, scale.labels.middle]).toEqual([
      top,
      topLabel,
      middleLabel,
    ]);
  });

  test("halves the top for the middle", () => {
    expect(axisScale("usd", 4.5).middle).toBe(2.5);
  });

  test("writes the dollar sign on zero", () => {
    expect(axisScale("usd", 1).labels.zero).toBe("$0");
  });
});

describe("axisScale of durations", () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  test("uses minutes with the minimum top while nothing is measured", () => {
    expect(axisScale("duration", 0)).toEqual({
      top: 10 * MINUTE,
      middle: 5 * MINUTE,
      labels: { top: "10分", middle: "5分", zero: "0" },
    });
  });

  test("tops forty-five minutes at fifty minutes", () => {
    expect(axisScale("duration", 45 * MINUTE).labels.top).toBe("50分");
  });

  test("keeps fifty minutes in minutes", () => {
    expect(axisScale("duration", 50 * MINUTE).labels.top).toBe("50分");
  });

  test("moves to hours just above fifty minutes", () => {
    expect(axisScale("duration", 51 * MINUTE)).toEqual({
      top: HOUR,
      middle: HOUR / 2,
      labels: { top: "1時間", middle: "0.5時間", zero: "0" },
    });
  });

  test("tops ninety minutes at two hours", () => {
    expect(axisScale("duration", 90 * MINUTE).labels).toEqual({
      top: "2時間",
      middle: "1時間",
      zero: "0",
    });
  });

  test("keeps twenty hours in hours", () => {
    expect(axisScale("duration", 20 * HOUR).labels.top).toBe("20時間");
  });

  test("moves to days just above twenty hours", () => {
    expect(axisScale("duration", 21 * HOUR)).toEqual({
      top: DAY,
      middle: DAY / 2,
      labels: { top: "1日", middle: "0.5日", zero: "0" },
    });
  });

  test("tops three days at four days", () => {
    expect(axisScale("duration", 3 * DAY).labels.top).toBe("4日");
  });
});

describe("trendTitle", () => {
  test.each([
    ["day", "日ごとの推移"],
    ["week", "週ごとの推移"],
  ] as const)("names the buckets of a %s series", (by, title) => {
    expect(trendTitle(by)).toBe(title);
  });
});

describe("parseTrendMetric", () => {
  test("reads a known id", () => {
    expect(parseTrendMetric("costUsdPerMerge")).toBe("costUsdPerMerge");
  });

  test("refuses an unknown id", () => {
    expect(parseTrendMetric("nope")).toBeUndefined();
  });

  test("knows every number once", () => {
    expect(new Set(TREND_METRIC_IDS).size).toBe(TREND_METRIC_IDS.length);
  });
});

describe("trendMetricChangeHandler", () => {
  test("passes a known id on", () => {
    const chosen: string[] = [];
    trendMetricChangeHandler((metric) => chosen.push(metric))("withMust");
    expect(chosen).toEqual(["withMust"]);
  });

  test("does nothing for an unknown value", () => {
    const chosen: string[] = [];
    trendMetricChangeHandler((metric) => chosen.push(metric))("nope");
    expect(chosen).toEqual([]);
  });
});

describe("trendFormOf", () => {
  test.each([
    ["mergedCount", "bars"],
    ["mergedUntouched", "bars"],
    ["laterDefects", "bars"],
    ["totalCost", "bars"],
    ["stoppedRuns", "bars"],
    ["medianMsInReview", "line"],
    ["costUsdPerMerge", "line"],
    ["reviewCount", "bars"],
    ["costUsdPerReview", "line"],
    ["withoutFindings", "bars"],
    ["withMust", "bars"],
  ] as const)("draws %s as %s", (metric, form) => {
    expect(trendFormOf(metric)).toBe(form);
  });
});

describe("trendModel of the untouched merges", () => {
  test("keeps the order of the buckets, oldest first", () => {
    expect(
      trendModel(DAYS, TODAY, "mergedUntouched").buckets.map((b) => b.since),
    ).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
  });

  test("draws bars", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").form).toBe("bars");
  });

  test("uses the minimum top while the tallest bar is lower", () => {
    expect(barsOf(DAYS, "mergedUntouched").axis.top).toBe(MIN_CHART_TOP);
  });

  test("lets the tallest bar set the top once it passes the minimum", () => {
    expect(barsOf(WEEKS, "mergedUntouched").axis.top).toBe(8);
  });

  test("puts the middle line at half of the top", () => {
    expect(barsOf(WEEKS, "mergedUntouched").axis.middle).toBe(4);
  });

  test("splits a bar into the untouched part and the rest", () => {
    const bar = barsOf(DAYS, "mergedUntouched").bars[1];
    expect([bar?.accent, bar?.rest]).toEqual([2, 1]);
  });

  test("sizes the parts against the top", () => {
    const bar = barsOf(DAYS, "mergedUntouched").bars[1];
    expect([bar?.accentPercent, bar?.restPercent]).toEqual([50, 25]);
  });

  test("draws a bucket without pull requests as no bar", () => {
    const bar = barsOf(DAYS, "mergedUntouched").bars[0];
    expect([bar?.total, bar?.accentPercent, bar?.restPercent]).toEqual([
      0, 0, 0,
    ]);
  });

  test("never lets the rest go below zero", () => {
    const odd: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 1, 2)],
    };
    expect(barsOf(odd, "mergedUntouched").bars[0]?.rest).toBe(0);
  });

  test("writes the two lines of the tooltip", () => {
    expect(
      trendModel(DAYS, TODAY, "mergedUntouched").buckets[1]?.lines,
    ).toEqual([
      { name: "終わった PR", value: "3" },
      { name: "人の手を入れずにマージ", value: "2" },
    ]);
  });

  test("writes the spoken line of a bucket with the label and the lines", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").buckets[1]?.spoken).toBe(
      "12月12日、終わった PR 3、人の手を入れずにマージ 2",
    );
  });

  test("writes the cells of the hidden table", () => {
    expect(
      trendModel(DAYS, TODAY, "mergedUntouched").buckets[1]?.cells,
    ).toEqual(["3", "2"]);
  });

  test("names the columns of the hidden table", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").texts.headers).toEqual([
      "終わった PR",
      "人の手を入れずにマージ",
    ]);
  });

  test("names the two parts in the legend", () => {
    expect(barsOf(DAYS, "mergedUntouched").legend).toEqual({
      accent: "人の手を入れずにマージ",
      rest: "そのほかの終わった PR",
    });
  });

  test("is empty when no pull request ended in any bucket", () => {
    const none: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 0, 0)],
    };
    expect(trendModel(none, TODAY, "mergedUntouched").empty).toBe(true);
  });

  test("is not empty when a pull request ended", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").empty).toBe(false);
  });

  test("says that no pull request ended when it is empty", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").texts.empty).toBe(
      "この期間に終わった PR はありません。",
    );
  });
});

describe("trendModel of the days", () => {
  test("labels every day of a short series of days", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").dayLabels).toEqual([
      "12月11日",
      "12",
      "13",
    ]);
  });

  test("writes the month again where the month changes", () => {
    const across: MetricsSeries = {
      by: "day",
      buckets: [
        bucket("2026-11-29", "2026-11-29", 0, 0),
        bucket("2026-11-30", "2026-11-30", 0, 0),
        bucket("2026-12-01", "2026-12-01", 0, 0),
        bucket("2026-12-02", "2026-12-02", 0, 0),
      ],
    };
    expect(trendModel(across, TODAY, "mergedUntouched").dayLabels).toEqual([
      "11月29日",
      "30",
      "12月1日",
      "2",
    ]);
  });

  test("never writes a year in a label under a slot", () => {
    const across: MetricsSeries = {
      by: "day",
      buckets: [
        bucket("2025-12-31", "2025-12-31", 0, 0),
        bucket("2026-01-01", "2026-01-01", 0, 0),
      ],
    };
    expect(trendModel(across, TODAY, "mergedUntouched").dayLabels).toEqual([
      "12月31日",
      "1月1日",
    ]);
  });

  test("keeps the year in the tooltip of a day in another year", () => {
    const across: MetricsSeries = {
      by: "day",
      buckets: [bucket("2025-12-31", "2025-12-31", 0, 0)],
    };
    expect(trendModel(across, TODAY, "mergedUntouched").buckets[0]?.label).toBe(
      "2025年12月31日",
    );
  });

  test("labels only the ends of a long series of days", () => {
    const long: MetricsSeries = {
      by: "day",
      buckets: Array.from({ length: 8 }, (_, index) =>
        bucket(`2026-12-0${index + 1}`, `2026-12-0${index + 1}`, 0, 0),
      ),
    };
    expect(
      trendModel(long, TODAY, "mergedUntouched").dayLabels,
    ).toBeUndefined();
  });

  test("labels only the ends of a series of weeks", () => {
    expect(
      trendModel(WEEKS, TODAY, "mergedUntouched").dayLabels,
    ).toBeUndefined();
  });

  test("names a day bucket by its day", () => {
    expect(trendModel(DAYS, TODAY, "mergedUntouched").buckets[1]?.label).toBe(
      "12月12日",
    );
  });

  test("names a week bucket by both ends", () => {
    expect(trendModel(WEEKS, TODAY, "mergedUntouched").buckets[1]?.label).toBe(
      "11月30日〜12月6日",
    );
  });

  test("names a week bucket of one day by that day", () => {
    const short: MetricsSeries = {
      by: "week",
      buckets: [bucket("2026-12-13", "2026-12-13", 1, 1)],
    };
    expect(trendModel(short, TODAY, "mergedUntouched").buckets[0]?.label).toBe(
      "12月13日",
    );
  });

  test("labels the ends of the chart with the first and last day", () => {
    const model = trendModel(WEEKS, TODAY, "mergedUntouched");
    expect([model.startLabel, model.endLabel]).toEqual([
      "11月23日",
      "12月13日",
    ]);
  });

  test("writes the year of a day that is not in the current year", () => {
    const old: MetricsSeries = {
      by: "day",
      buckets: [bucket("2025-12-31", "2025-12-31", 1, 1)],
    };
    expect(trendModel(old, TODAY, "mergedUntouched").startLabel).toBe(
      "2025年12月31日",
    );
  });

  test("has no buckets and no labels without buckets", () => {
    const model = trendModel(
      { by: "day", buckets: [] },
      TODAY,
      "mergedUntouched",
    );
    expect([model.buckets, model.startLabel, model.endLabel]).toEqual([
      [],
      "",
      "",
    ]);
  });
});

describe("trendModel of the stopped runs", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", {
        stoppedRuns: { numerator: 1, denominator: 3 },
      }),
      metricsBucket("2026-12-13", "2026-12-13", {
        stoppedRuns: { numerator: 0, denominator: 0 },
      }),
    ],
  };

  test("sizes a bar by the runs that started", () => {
    expect(barsOf(series, "stoppedRuns").bars.map((bar) => bar?.total)).toEqual(
      [3, 0],
    );
  });

  test("puts the runs that stopped in the accent part", () => {
    const bar = barsOf(series, "stoppedRuns").bars[0];
    expect([bar?.accent, bar?.rest]).toEqual([1, 2]);
  });

  test("writes the two lines of the tooltip", () => {
    expect(trendModel(series, TODAY, "stoppedRuns").buckets[0]?.lines).toEqual([
      { name: "始めた実行", value: "3" },
      { name: "止まった実行", value: "1" },
    ]);
  });

  test("names the part that did not stop in the legend", () => {
    expect(barsOf(series, "stoppedRuns").legend?.rest).toBe("そのほかの実行");
  });

  test("is empty when no run started", () => {
    expect(trendModel(NOTHING, TODAY, "stoppedRuns").empty).toBe(true);
  });

  test("says that no run started when it is empty", () => {
    expect(trendModel(DAYS, TODAY, "stoppedRuns").texts.empty).toBe(
      "この期間に始めた実行はありません。",
    );
  });
});

describe("trendModel of the time in review", () => {
  const MINUTE = 60_000;
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-11", "2026-12-11", {
        medianMsInReview: 30 * MINUTE,
      }),
      metricsBucket("2026-12-12", "2026-12-12", { medianMsInReview: null }),
      metricsBucket("2026-12-13", "2026-12-13", {
        medianMsInReview: 90 * MINUTE,
      }),
    ],
  };

  test("draws a line", () => {
    expect(trendModel(series, TODAY, "medianMsInReview").form).toBe("line");
  });

  test("tops the axis at the nice top of the longest median", () => {
    expect(trendModel(series, TODAY, "medianMsInReview").axis.labels.top).toBe(
      "2時間",
    );
  });

  test("puts a point where there is a median and leaves a gap where there is none", () => {
    expect(
      lineOf(series, "medianMsInReview").points.map(
        (point) => point === undefined,
      ),
    ).toEqual([false, true, false]);
  });

  test("writes the median as a duration", () => {
    expect(
      trendModel(series, TODAY, "medianMsInReview").buckets[0]?.lines,
    ).toEqual([{ name: "確認待ちの時間の中央値", value: "30分" }]);
  });

  test("writes a dash for a bucket without a median", () => {
    expect(
      trendModel(series, TODAY, "medianMsInReview").buckets[1]?.lines,
    ).toEqual([{ name: "確認待ちの時間の中央値", value: "—" }]);
  });

  test("gives one column in the hidden table", () => {
    expect(trendModel(series, TODAY, "medianMsInReview").texts.headers).toEqual(
      ["確認待ちの時間の中央値"],
    );
  });

  test("gives one cell per bucket in the hidden table", () => {
    expect(
      trendModel(series, TODAY, "medianMsInReview").buckets[2]?.cells,
    ).toEqual(["1時間30分"]);
  });

  test("is empty when no median could be given", () => {
    expect(trendModel(NOTHING, TODAY, "medianMsInReview").empty).toBe(true);
  });

  test("is not empty when one median could be given", () => {
    expect(trendModel(series, TODAY, "medianMsInReview").empty).toBe(false);
  });

  test("says that no time could be measured when it is empty", () => {
    expect(trendModel(DAYS, TODAY, "medianMsInReview").texts.empty).toBe(
      "この期間に確認待ちの時間を測れた PR はありません。",
    );
  });
});

describe("trendModel of the cost per merge", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", {
        costUsdPerMerge: 2.314,
        mergedCount: 3,
      }),
      metricsBucket("2026-12-13", "2026-12-13", {
        costUsdPerMerge: null,
        mergedCount: 0,
      }),
    ],
  };

  test("draws a line", () => {
    expect(trendModel(series, TODAY, "costUsdPerMerge").form).toBe("line");
  });

  test("tops the axis in dollars", () => {
    expect(trendModel(series, TODAY, "costUsdPerMerge").axis.labels.top).toBe(
      "$4",
    );
  });

  test("writes the cost and the merges that it was divided by", () => {
    expect(
      trendModel(series, TODAY, "costUsdPerMerge").buckets[0]?.lines,
    ).toEqual([
      { name: "マージ1件あたりの費用", value: "$2.31" },
      { name: "マージ", value: "3件" },
    ]);
  });

  test("writes a dash for the cost of a bucket without merges", () => {
    expect(
      trendModel(series, TODAY, "costUsdPerMerge").buckets[1]?.lines,
    ).toEqual([
      { name: "マージ1件あたりの費用", value: "—" },
      { name: "マージ", value: "0件" },
    ]);
  });

  test("gives two columns in the hidden table", () => {
    expect(trendModel(series, TODAY, "costUsdPerMerge").texts.headers).toEqual([
      "マージ1件あたりの費用",
      "マージ",
    ]);
  });

  test("gives two cells per bucket in the hidden table", () => {
    expect(
      trendModel(series, TODAY, "costUsdPerMerge").buckets[0]?.cells,
    ).toEqual(["$2.31", "3件"]);
  });

  test("puts one point on the line for the only bucket with a cost", () => {
    expect(
      lineOf(series, "costUsdPerMerge").points.filter(
        (point) => point !== undefined,
      ),
    ).toHaveLength(1);
  });

  test("keeps a cost of zero as a point on the bottom", () => {
    const zero: MetricsSeries = {
      by: "day",
      buckets: [
        metricsBucket("2026-12-13", "2026-12-13", { costUsdPerMerge: 0 }),
      ],
    };
    expect(lineOf(zero, "costUsdPerMerge").points[0]?.y).toBe(100);
  });
});

const REVIEW_DAYS: MetricsSeries = {
  by: "day",
  buckets: [
    reviewBucket("2026-12-11", "2026-12-11", 0, 0),
    reviewBucket("2026-12-12", "2026-12-12", 5, 2),
    reviewBucket("2026-12-13", "2026-12-13", 1, 1),
  ],
};

describe("trendModel of the review count", () => {
  test("sizes a bar by the number of reviews", () => {
    expect(
      barsOf(REVIEW_DAYS, "reviewCount").bars.map((bar) => bar?.total),
    ).toEqual([0, 5, 1]);
  });

  test("splits a bar into the reviews that ran code and the rest", () => {
    const bar = barsOf(REVIEW_DAYS, "reviewCount").bars[1];
    expect([bar?.accent, bar?.rest]).toEqual([2, 3]);
  });

  test("sizes the parts against the top", () => {
    const bar = barsOf(REVIEW_DAYS, "reviewCount").bars[1];
    expect([bar?.accentPercent, bar?.restPercent]).toEqual([
      (2 / 6) * 100,
      (3 / 6) * 100,
    ]);
  });

  test("lets the tallest bar of reviews set the top", () => {
    expect(barsOf(REVIEW_DAYS, "reviewCount").axis.top).toBe(6);
  });

  test("writes the two lines of the tooltip", () => {
    expect(
      trendModel(REVIEW_DAYS, TODAY, "reviewCount").buckets[1]?.lines,
    ).toEqual([
      { name: "レビュー", value: "5" },
      { name: "コードを動かしたレビュー", value: "2" },
    ]);
  });

  test("is empty when no review ran in any bucket", () => {
    expect(
      trendModel(
        {
          by: "day",
          buckets: [reviewBucket("2026-12-13", "2026-12-13", 0, 0)],
        },
        TODAY,
        "reviewCount",
      ).empty,
    ).toBe(true);
  });

  test("ignores the pull requests of a bucket", () => {
    expect(trendModel(DAYS, TODAY, "reviewCount").empty).toBe(true);
  });

  test("names the part that only reads in the legend", () => {
    expect(barsOf(REVIEW_DAYS, "reviewCount").legend).toEqual({
      accent: "コードを動かしたレビュー",
      rest: "読むだけのレビュー",
    });
  });

  test("says that there were no reviews when it is empty", () => {
    expect(trendModel(DAYS, TODAY, "reviewCount").texts.empty).toBe(
      "この期間にレビューはありません。",
    );
  });

  test("names the hidden table after the reviews", () => {
    expect(trendModel(DAYS, TODAY, "reviewCount").texts.caption).toBe(
      "区切りごとのレビューの数",
    );
  });
});

describe("trendModel of the cost per review", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", {
        reviews: reviewMetrics({ count: 4, costUsdPerReview: 0.42 }),
      }),
      metricsBucket("2026-12-13", "2026-12-13", {
        reviews: reviewMetrics({ count: 0, costUsdPerReview: null }),
      }),
    ],
  };

  test("draws a line", () => {
    expect(trendModel(series, TODAY, "costUsdPerReview").form).toBe("line");
  });

  test("writes the cost and the number of reviews", () => {
    expect(
      trendModel(series, TODAY, "costUsdPerReview").buckets[0]?.lines,
    ).toEqual([
      { name: "レビュー1回あたりの費用", value: "$0.42" },
      { name: "レビュー", value: "4回" },
    ]);
  });

  test("tops the axis at fifty cents", () => {
    expect(trendModel(series, TODAY, "costUsdPerReview").axis.labels.top).toBe(
      "$0.50",
    );
  });

  test("is empty when no cost could be given", () => {
    expect(trendModel(REVIEW_DAYS, TODAY, "costUsdPerReview").empty).toBe(true);
  });
});

describe("trendModel of the reviews without findings", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", {
        reviews: reviewMetrics({
          withoutFindings: { numerator: 2, denominator: 3 },
        }),
      }),
      metricsBucket("2026-12-13", "2026-12-13", {}),
    ],
  };

  test("sizes a bar by the reviews whose findings were counted", () => {
    expect(
      barsOf(series, "withoutFindings").bars.map((bar) => bar?.total),
    ).toEqual([3, 0]);
  });

  test("puts the reviews without findings in the accent part", () => {
    const bar = barsOf(series, "withoutFindings").bars[0];
    expect([bar?.accent, bar?.rest]).toEqual([2, 1]);
  });

  test("writes the two lines of the tooltip", () => {
    expect(
      trendModel(series, TODAY, "withoutFindings").buckets[0]?.lines,
    ).toEqual([
      { name: "指摘を数えたレビュー", value: "3" },
      { name: "指摘のないレビュー", value: "2" },
    ]);
  });

  test("names the part with findings in the legend", () => {
    expect(barsOf(series, "withoutFindings").legend?.rest).toBe(
      "指摘のあるレビュー",
    );
  });

  test("says that no review was counted when it is empty", () => {
    expect(trendModel(DAYS, TODAY, "withoutFindings").texts.empty).toBe(
      "この期間に指摘を数えたレビューはありません。",
    );
  });
});

describe("trendModel of the reviews with a MUST", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-13", "2026-12-13", {
        reviews: reviewMetrics({ withMust: { numerator: 1, denominator: 4 } }),
      }),
    ],
  };

  test("writes the two lines of the tooltip", () => {
    expect(trendModel(series, TODAY, "withMust").buckets[0]?.lines).toEqual([
      { name: "指摘を数えたレビュー", value: "4" },
      { name: "MUST のあるレビュー", value: "1" },
    ]);
  });

  test("names the part without a MUST in the legend", () => {
    expect(barsOf(series, "withMust").legend?.rest).toBe("MUST のないレビュー");
  });

  test("is empty when no review was counted", () => {
    expect(trendModel(DAYS, TODAY, "withMust").empty).toBe(true);
  });
});

describe("trendModel of the merged pull requests", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-13", "2026-12-13", {
        pullRequestCount: 4,
        mergedCount: 3,
      }),
    ],
  };

  test("splits a bar into the merged and the closed", () => {
    const bar = barsOf(series, "mergedCount").bars[0];
    expect([bar?.total, bar?.accent, bar?.rest]).toEqual([4, 3, 1]);
  });

  test("names the two parts in the legend", () => {
    expect(barsOf(series, "mergedCount").legend).toEqual({
      accent: "マージした PR",
      rest: "閉じた PR",
    });
  });
});

describe("trendModel of the later defects", () => {
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", {
        laterDefects: { numerator: 2, denominator: 9 },
      }),
      metricsBucket("2026-12-13", "2026-12-13", {
        laterDefects: { numerator: 0, denominator: 3 },
      }),
    ],
  };

  test("sizes a bar by the defects, not by the merges", () => {
    expect(
      barsOf(series, "laterDefects").bars.map((bar) => bar?.total),
    ).toEqual([2, 0]);
  });

  test("fills a bar with one color", () => {
    expect(barsOf(series, "laterDefects").legend).toBeUndefined();
  });

  test("writes the defects and the merges that they were found in", () => {
    expect(barsOf(series, "laterDefects").buckets[0]?.lines).toEqual([
      { name: "後からの不具合", value: "2件" },
      { name: "マージした PR", value: "9件" },
    ]);
  });

  test("gives the small trend the defects", () => {
    expect(trendValues(series, "laterDefects")).toEqual([2, 0]);
  });

  test("says that no defect was found when it is empty", () => {
    const model = barsOf(NOTHING, "laterDefects");
    expect([model.empty, model.texts.empty]).toEqual([
      true,
      "この期間にマージした PR に、後からの不具合はありません。",
    ]);
  });
});

describe("trendModel of the total cost", () => {
  const spent = (totalUsd: number) => ({
    spending: {
      totalUsd,
      byWork: {
        implementation: totalUsd,
        review: 0,
        investigation: 0,
        audit: 0,
      },
    },
  });
  const series: MetricsSeries = {
    by: "day",
    buckets: [
      metricsBucket("2026-12-12", "2026-12-12", spent(0.3)),
      metricsBucket("2026-12-13", "2026-12-13", spent(519.6)),
    ],
  };

  test("tops the axis in dollars", () => {
    expect(barsOf(series, "totalCost").axis.labels.top).toBe("$1,000");
  });

  test("sizes a bar by the cost of the bucket", () => {
    expect(barsOf(series, "totalCost").bars.map((bar) => bar?.total)).toEqual([
      0.3, 519.6,
    ]);
  });

  test("writes the cost of a bucket with its cents", () => {
    expect(barsOf(series, "totalCost").buckets[1]?.lines).toEqual([
      { name: "費用の合計", value: "$519.60" },
    ]);
  });

  test("says that nothing was spent when it is empty", () => {
    const model = barsOf(NOTHING, "totalCost");
    expect([model.empty, model.texts.empty]).toEqual([
      true,
      "この期間に費用はかかっていません。",
    ]);
  });
});

describe("trendValues", () => {
  test("gives the height of a bar for a count", () => {
    expect(trendValues(DAYS, "mergedUntouched")).toEqual([0, 3, 1]);
  });

  test("gives the denominator for a ratio", () => {
    expect(
      trendValues(
        {
          by: "day",
          buckets: [
            metricsBucket("2026-12-13", "2026-12-13", {
              stoppedRuns: { numerator: 1, denominator: 5 },
            }),
          ],
        },
        "stoppedRuns",
      ),
    ).toEqual([5]);
  });

  test("gives the value of a line with nulls for the gaps", () => {
    expect(
      trendValues(
        {
          by: "day",
          buckets: [
            metricsBucket("2026-12-12", "2026-12-12", { costUsdPerMerge: 1.5 }),
            metricsBucket("2026-12-13", "2026-12-13", {
              costUsdPerMerge: null,
            }),
          ],
        },
        "costUsdPerMerge",
      ),
    ).toEqual([1.5, null]);
  });
});

describe("a count with a record", () => {
  const SINCE = "2026-12-11T03:00:00.000Z";
  const none = { count: null, recording: "none", since: SINCE } as const;
  const full = (count: number) =>
    ({ count, recording: "full", since: SINCE }) as const;
  const partial = (count: number) =>
    ({ count, recording: "partial", since: SINCE }) as const;

  function errorDays(
    ...counts: readonly ReturnType<
      typeof full | typeof partial | (() => typeof none)
    >[]
  ): MetricsSeries {
    return {
      by: "day",
      buckets: counts.map((internalErrors, index) => {
        const day = `2026-12-${10 + index}`;
        return metricsBucket(day, day, { internalErrors });
      }),
    };
  }

  const MIXED = errorDays(none, partial(2), full(0), full(8));

  test("draws no bar for a bucket without a record", () => {
    expect(
      barsOf(MIXED, "internalErrors").bars.map((bar) => bar?.total),
    ).toEqual([undefined, 2, 0, 8]);
  });

  test("fills a bar with one color", () => {
    expect(barsOf(MIXED, "internalErrors").bars.at(-1)).toEqual({
      total: 8,
      accent: 8,
      rest: 0,
      accentPercent: 100,
      restPercent: 0,
    });
  });

  test("has no legend", () => {
    expect(barsOf(MIXED, "internalErrors").legend).toBeUndefined();
  });

  test("tells a bucket without a record from one with no errors", () => {
    expect(
      barsOf(MIXED, "internalErrors").buckets.map((one) => one.cells),
    ).toEqual([["記録なし"], ["2件以上"], ["0件"], ["8件"]]);
  });

  test("speaks of a bucket without a record", () => {
    expect(barsOf(MIXED, "internalErrors").buckets[0]?.spoken).toBe(
      "12月10日、内部エラー 記録なし",
    );
  });

  test("gives the small trend no value for a bucket without a record", () => {
    expect(trendValues(MIXED, "internalErrors")).toEqual([null, 2, 0, 8]);
  });

  test("is drawn as bars", () => {
    expect(trendFormOf("internalErrors")).toBe("bars");
  });

  test.each([
    ["no error", errorDays(full(0)), "この期間に内部エラーはありません。"],
    [
      "no record",
      errorDays(none, none),
      "この期間は、記録を始める前か、保存の期限を過ぎています。",
    ],
    [
      "no error in the part with a record",
      errorDays(none, partial(0), full(0)),
      "12月11日からの記録に、内部エラーはありません。",
    ],
  ])("says what an empty chart means (%s)", (_case, series, text) => {
    const model = barsOf(series, "internalErrors");

    expect([model.empty, model.texts.empty]).toEqual([true, text]);
  });

  test("says there were no buckets to chart without failing", () => {
    expect(
      barsOf({ by: "day", buckets: [] }, "unexpectedStops").texts.empty,
    ).toBe("この期間に予期しない停止はありません。");
  });
});
