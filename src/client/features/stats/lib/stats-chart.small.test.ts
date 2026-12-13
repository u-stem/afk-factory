import { describe, expect, test } from "bun:test";

import {
  bucket,
  reviewBucket,
} from "@/client/features/stats/lib/metrics.test-support";
import {
  chartModel,
  MIN_CHART_TOP,
  niceTop,
  trendTitle,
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

describe("trendTitle", () => {
  test.each([
    ["day", "日ごとの推移"],
    ["week", "週ごとの推移"],
  ] as const)("names the buckets of a %s series", (by, title) => {
    expect(trendTitle(by)).toBe(title);
  });
});

describe("chartModel", () => {
  test("keeps the order of the buckets, oldest first", () => {
    expect(
      chartModel(DAYS, TODAY, "pullRequests").bars.map((bar) => bar.since),
    ).toEqual(["2026-12-11", "2026-12-12", "2026-12-13"]);
  });

  test("uses the minimum top while the tallest bar is lower", () => {
    expect(chartModel(DAYS, TODAY, "pullRequests").top).toBe(MIN_CHART_TOP);
  });

  test("lets the tallest bar set the top once it passes the minimum", () => {
    expect(chartModel(WEEKS, TODAY, "pullRequests").top).toBe(8);
  });

  test("puts the middle line at half of the top", () => {
    expect(chartModel(WEEKS, TODAY, "pullRequests").middle).toBe(4);
  });

  test("rounds the top up to a number that halves evenly", () => {
    const tall: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 9, 6)],
    };
    expect([
      chartModel(tall, TODAY, "pullRequests").top,
      chartModel(tall, TODAY, "pullRequests").middle,
    ]).toEqual([10, 5]);
  });

  test("splits a bar into the untouched part and the rest", () => {
    const bar = chartModel(DAYS, TODAY, "pullRequests").bars[1];
    expect([bar?.accent, bar?.rest]).toEqual([2, 1]);
  });

  test("sizes the parts against the top", () => {
    const bar = chartModel(DAYS, TODAY, "pullRequests").bars[1];
    expect([bar?.accentPercent, bar?.restPercent]).toEqual([50, 25]);
  });

  test("draws a bucket without pull requests as no bar", () => {
    const bar = chartModel(DAYS, TODAY, "pullRequests").bars[0];
    expect([bar?.total, bar?.accentPercent, bar?.restPercent]).toEqual([
      0, 0, 0,
    ]);
  });

  test("never lets the rest go below zero", () => {
    const odd: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 1, 2)],
    };
    expect(chartModel(odd, TODAY, "pullRequests").bars[0]?.rest).toBe(0);
  });

  test("writes what a bar shows for the readout", () => {
    expect(chartModel(DAYS, TODAY, "pullRequests").bars[1]?.summary).toBe(
      "終わった PR 3、うち人の手を入れずにマージ 2",
    );
  });

  test("writes a readout for a bucket without pull requests too", () => {
    expect(chartModel(DAYS, TODAY, "pullRequests").bars[0]?.summary).toBe(
      "終わった PR 0、うち人の手を入れずにマージ 0",
    );
  });

  test("labels every day of a short series of days", () => {
    expect(chartModel(DAYS, TODAY, "pullRequests").dayLabels).toEqual([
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
    expect(chartModel(across, TODAY, "pullRequests").dayLabels).toEqual([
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
    expect(chartModel(across, TODAY, "pullRequests").dayLabels).toEqual([
      "12月31日",
      "1月1日",
    ]);
  });

  test("keeps the year in the readout of a day in another year", () => {
    const across: MetricsSeries = {
      by: "day",
      buckets: [bucket("2025-12-31", "2025-12-31", 0, 0)],
    };
    expect(chartModel(across, TODAY, "pullRequests").bars[0]?.label).toBe(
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
    expect(chartModel(long, TODAY, "pullRequests").dayLabels).toBeUndefined();
  });

  test("labels only the ends of a series of weeks", () => {
    expect(chartModel(WEEKS, TODAY, "pullRequests").dayLabels).toBeUndefined();
  });

  test("is empty when no pull request ended in any bucket", () => {
    const none: MetricsSeries = {
      by: "day",
      buckets: [bucket("2026-12-13", "2026-12-13", 0, 0)],
    };
    expect(chartModel(none, TODAY, "pullRequests").empty).toBe(true);
  });

  test("is not empty when a pull request ended", () => {
    expect(chartModel(DAYS, TODAY, "pullRequests").empty).toBe(false);
  });

  test("names a day bucket by its day", () => {
    expect(chartModel(DAYS, TODAY, "pullRequests").bars[1]?.label).toBe(
      "12月12日",
    );
  });

  test("names a week bucket by both ends", () => {
    expect(chartModel(WEEKS, TODAY, "pullRequests").bars[1]?.label).toBe(
      "11月30日〜12月6日",
    );
  });

  test("names a week bucket of one day by that day", () => {
    const short: MetricsSeries = {
      by: "week",
      buckets: [bucket("2026-12-13", "2026-12-13", 1, 1)],
    };
    expect(chartModel(short, TODAY, "pullRequests").bars[0]?.label).toBe(
      "12月13日",
    );
  });

  test("labels the ends of the chart with the first and last day", () => {
    const model = chartModel(WEEKS, TODAY, "pullRequests");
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
    expect(chartModel(old, TODAY, "pullRequests").startLabel).toBe(
      "2025年12月31日",
    );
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

describe("chartModel of the reviews", () => {
  test("sizes a bar by the number of reviews", () => {
    expect(
      chartModel(REVIEW_DAYS, TODAY, "reviews").bars.map((bar) => bar.total),
    ).toEqual([0, 5, 1]);
  });

  test("splits a bar into the reviews that ran code and the rest", () => {
    const bar = chartModel(REVIEW_DAYS, TODAY, "reviews").bars[1];
    expect([bar?.accent, bar?.rest]).toEqual([2, 3]);
  });

  test("sizes the parts against the top", () => {
    const bar = chartModel(REVIEW_DAYS, TODAY, "reviews").bars[1];
    expect([bar?.accentPercent, bar?.restPercent]).toEqual([
      (2 / 6) * 100,
      (3 / 6) * 100,
    ]);
  });

  test("lets the tallest bar of reviews set the top", () => {
    expect(chartModel(REVIEW_DAYS, TODAY, "reviews").top).toBe(6);
  });

  test("writes what a bar shows for the readout", () => {
    expect(chartModel(REVIEW_DAYS, TODAY, "reviews").bars[1]?.summary).toBe(
      "レビュー 5、うちコードを動かしたレビュー 2",
    );
  });

  test("is empty when no review ran in any bucket", () => {
    expect(
      chartModel(
        {
          by: "day",
          buckets: [reviewBucket("2026-12-13", "2026-12-13", 0, 0)],
        },
        TODAY,
        "reviews",
      ).empty,
    ).toBe(true);
  });

  test("is not empty when a review ran, whatever the pull requests were", () => {
    expect(chartModel(REVIEW_DAYS, TODAY, "reviews").empty).toBe(false);
  });

  test("ignores the pull requests of a bucket", () => {
    expect(chartModel(DAYS, TODAY, "reviews").empty).toBe(true);
  });

  test("names the two parts in the legend", () => {
    const { texts } = chartModel(REVIEW_DAYS, TODAY, "reviews");
    expect([texts.accentLegend, texts.restLegend]).toEqual([
      "コードを動かしたレビュー",
      "読むだけのレビュー",
    ]);
  });

  test("says that there were no reviews when it is empty", () => {
    expect(chartModel(DAYS, TODAY, "reviews").texts.empty).toBe(
      "この期間にレビューはありません。",
    );
  });
});

describe("chartModel of the pull requests", () => {
  test("names the two parts in the legend", () => {
    const { texts } = chartModel(DAYS, TODAY, "pullRequests");
    expect([texts.accentLegend, texts.restLegend]).toEqual([
      "人の手を入れずにマージ",
      "そのほかの終わった PR",
    ]);
  });

  test("ignores the reviews of a bucket", () => {
    expect(chartModel(REVIEW_DAYS, TODAY, "pullRequests").empty).toBe(true);
  });
});

describe("chartModel without buckets", () => {
  test("has no bars and no labels", () => {
    const model = chartModel({ by: "day", buckets: [] }, TODAY, "pullRequests");
    expect([model.bars, model.startLabel, model.endLabel]).toEqual([
      [],
      "",
      "",
    ]);
  });
});
